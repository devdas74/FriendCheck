import type { Request, Response, NextFunction } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { rateLimits } from '../db/schema.ts';

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_MEMORY_BUCKETS = 10_000;
const memoryBuckets = new Map<string, RateBucket>();

const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const MAX_DATABASE_CLEANUP_ROWS = 500;
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of memoryBuckets.entries()) {
    if (bucket.resetAt <= now) {
      memoryBuckets.delete(key);
    }
  }

  // Delete expired database buckets in bounded batches so abandoned keys cannot
  // accumulate indefinitely or cause an unbounded cleanup transaction.
  void db.execute(sql`
    WITH expired AS (
      SELECT key
      FROM rate_limits
      WHERE reset_at <= NOW()
      ORDER BY reset_at
      LIMIT ${MAX_DATABASE_CLEANUP_ROWS}
    )
    DELETE FROM rate_limits
    WHERE key IN (SELECT key FROM expired)
  `).catch((error: unknown) => {
    console.error('Rate-limit cleanup failed:', error);
  });
}, CLEANUP_INTERVAL_MS);

if (typeof cleanupTimer.unref === 'function') {
  cleanupTimer.unref();
}

/**
 * Derive client IP strictly from Express's proxy-verified `req.ip`.
 * Never blindly trust the leftmost client-spoofable X-Forwarded-For entry.
 */
export function getTrustedClientIp(req: Request): string {
  const raw = (req.ip || req.socket.remoteAddress || 'unknown').trim();
  const normalized = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return normalized.slice(0, 64) || 'unknown';
}

function setMemoryBucket(key: string, bucket: RateBucket) {
  if (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
    // Evict oldest insertion to keep memory strictly bounded
    const oldestKey = memoryBuckets.keys().next().value;
    if (oldestKey !== undefined) {
      memoryBuckets.delete(oldestKey);
    }
  }
  memoryBuckets.set(key, bucket);
}

export function createMemoryRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const clientPart = options.keyFn ? options.keyFn(req) : getTrustedClientIp(req);
    const key = `${options.name}:${clientPart}`;
    const existing = memoryBuckets.get(key);

    if (!existing || existing.resetAt <= now) {
      setMemoryBucket(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

/**
 * PostgreSQL-backed persistent rate limiter for write/auth routes so limits
 * survive container restarts without requiring paid Redis infrastructure.
 */
export function createPersistentRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: Request) => string;
  consume?: (
    key: string,
    now: Date,
    nextReset: Date,
  ) => Promise<{ count: number; resetAt: Date } | null | undefined>;
}) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const clientPart = options.keyFn ? options.keyFn(req) : getTrustedClientIp(req);
    const key = `${options.name}:${clientPart}`.slice(0, 180);
    const now = new Date();
    const nextReset = new Date(now.getTime() + options.windowMs);

    try {
      const row = options.consume
        ? await options.consume(key, now, nextReset)
        : (
            await db
              .insert(rateLimits)
              .values({
                key,
                count: 1,
                resetAt: nextReset,
              })
              .onConflictDoUpdate({
                target: rateLimits.key,
                set: {
                  count: sql`CASE WHEN ${rateLimits.resetAt} <= ${now} THEN 1 ELSE ${rateLimits.count} + 1 END`,
                  resetAt: sql`CASE WHEN ${rateLimits.resetAt} <= ${now} THEN ${nextReset} ELSE ${rateLimits.resetAt} END`,
                },
              })
              .returning({ count: rateLimits.count, resetAt: rateLimits.resetAt })
          )[0];

      if (!row) {
        throw new Error('Persistent rate limiter did not return an updated bucket.');
      }
      if (row.count > options.maxRequests) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((row.resetAt.getTime() - Date.now()) / 1000),
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: 'Too many requests. Please wait a moment and try again.',
        });
        return;
      }

      next();
    } catch (error) {
      // Sensitive routes must not silently lose shared protection when PostgreSQL
      // is unavailable. Reject temporarily and let the caller retry.
      console.error('Persistent rate limit error:', error);
      res.setHeader('Retry-After', '30');
      res.status(503).json({
        error: 'Request protection is temporarily unavailable. Please try again shortly.',
      });
    }
  };
}

export function verifySameOrigin(req: Request, res: Response, next: NextFunction): void {
  // Browser state-changing requests must carry Origin. Referer is accepted only
  // as a same-origin fallback for older browser clients.
  const candidate = req.headers.origin || req.headers.referer;
  const requestHost = req.get('host');

  if (!candidate || !requestHost) {
    res.status(403).json({ error: 'A same-origin browser request is required.' });
    return;
  }

  try {
    const candidateUrl = new URL(candidate);
    const expectedUrl = new URL(`${req.protocol}://${requestHost}`);

    if (
      (candidateUrl.protocol === 'http:' || candidateUrl.protocol === 'https:') &&
      !candidateUrl.username &&
      !candidateUrl.password &&
      candidateUrl.origin === expectedUrl.origin
    ) {
      next();
      return;
    }
  } catch {
    // Reject malformed Origin or Referer headers.
  }

  res.status(403).json({ error: 'Cross-origin request rejected.' });
}
