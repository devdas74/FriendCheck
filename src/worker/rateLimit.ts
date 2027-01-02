import { getTrustedClientIp, jsonResponse } from "./http.ts";

export const MAX_RATE_LIMIT_CLEANUP_ROWS = 500;

export interface RateLimitRule {
  name: string;
  windowMs: number;
  maxRequests: number;
  keyFn?: (request: Request) => string;
}

export interface RateLimitBucketResult {
  count: number;
  resetAt: number;
}

export type RateLimitConsumeFn = (
  key: string,
  nowMs: number,
  nextResetMs: number,
) => Promise<RateLimitBucketResult | null | undefined>;

export async function consumeD1RateLimit(
  db: D1Database,
  key: string,
  nowMs: number,
  nextResetMs: number,
): Promise<RateLimitBucketResult | null> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, reset_at)
       VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
         reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
       RETURNING count, reset_at`,
    )
    .bind(key, nextResetMs, nowMs)
    .first<{ count: number; reset_at: number }>();

  if (!row) return null;
  return {
    count: Number(row.count),
    resetAt: Number(row.reset_at),
  };
}

/**
 * Persistent D1-backed rate limiter shared across all Cloudflare Workers isolates.
 * Fails closed (503) if D1 is unavailable so sensitive endpoints never lose
 * abuse protection silently.
 */
export async function enforcePersistentRateLimit(
  db: D1Database,
  request: Request,
  rule: RateLimitRule,
  consume?: RateLimitConsumeFn,
): Promise<Response | null> {
  const clientPart = rule.keyFn
    ? rule.keyFn(request)
    : getTrustedClientIp(request);
  const key = `${rule.name}:${clientPart}`.slice(0, 180);
  const nowMs = Date.now();
  const nextResetMs = nowMs + rule.windowMs;

  try {
    const result = consume
      ? await consume(key, nowMs, nextResetMs)
      : await consumeD1RateLimit(db, key, nowMs, nextResetMs);

    if (!result) {
      throw new Error(
        "Persistent rate limiter did not return an updated bucket.",
      );
    }

    if (result.count > rule.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((result.resetAt - Date.now()) / 1000),
      );
      return jsonResponse(
        { error: "Too many requests. Please wait a moment and try again." },
        429,
        { "Retry-After": String(retryAfterSec) },
      );
    }

    return null;
  } catch (error) {
    console.error("Persistent rate limit error:", error);
    return jsonResponse(
      {
        error:
          "Request protection is temporarily unavailable. Please try again shortly.",
      },
      503,
      { "Retry-After": "30" },
    );
  }
}

export async function cleanupExpiredRateLimits(
  db: D1Database,
  nowMs = Date.now(),
): Promise<number> {
  const res = await db
    .prepare(
      `DELETE FROM rate_limits
       WHERE key IN (
         SELECT key
         FROM rate_limits
         WHERE reset_at <= ?1
         ORDER BY reset_at ASC
         LIMIT ?2
       )`,
    )
    .bind(nowMs, MAX_RATE_LIMIT_CLEANUP_ROWS)
    .run();
  return Number(res.meta.changes ?? 0);
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const MAX_MEMORY_BUCKETS = 10_000;
const memoryBuckets = new Map<string, MemoryBucket>();

/**
 * Lightweight per-isolate limiter for public read routes so normal browsing
 * does not consume Cloudflare D1 Free's 100,000 daily row-write quota.
 * Sensitive write/auth routes MUST use enforcePersistentRateLimit instead.
 */
export function enforceReadRateLimit(
  request: Request,
  rule: RateLimitRule = RATE_LIMIT_RULES.publicRead,
): Response | null {
  const now = Date.now();
  const clientPart = rule.keyFn
    ? rule.keyFn(request)
    : getTrustedClientIp(request);
  const key = `${rule.name}:${clientPart}`.slice(0, 180);
  const existing = memoryBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (memoryBuckets.size >= MAX_MEMORY_BUCKETS) {
      const oldestKey = memoryBuckets.keys().next().value;
      if (oldestKey !== undefined) memoryBuckets.delete(oldestKey);
    }
    memoryBuckets.set(key, { count: 1, resetAt: now + rule.windowMs });
    return null;
  }

  if (existing.count >= rule.maxRequests) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((existing.resetAt - now) / 1000),
    );
    return jsonResponse(
      { error: "Too many requests. Please wait a moment and try again." },
      429,
      { "Retry-After": String(retryAfterSec) },
    );
  }

  existing.count += 1;
  return null;
}

export const RATE_LIMIT_RULES = {
  publicRead: {
    name: "public_read",
    windowMs: 60 * 1000,
    maxRequests: 120,
  },
  createQuiz: {
    name: "create_quiz",
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
  },
  startPlay: {
    name: "start_play",
    windowMs: 10 * 60 * 1000,
    maxRequests: 100,
  },
  submitAttempt: {
    name: "submit_attempt",
    windowMs: 10 * 60 * 1000,
    maxRequests: 60,
  },
  createCreatorSpace: {
    name: "create_creator_space",
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
  },
  spaceRecover: {
    name: "space_recover",
    windowMs: 15 * 60 * 1000,
    maxRequests: 10,
  },
  spacePairingStart: {
    name: "space_pairing_start",
    windowMs: 10 * 60 * 1000,
    maxRequests: 20,
  },
  spacePairingInspect: {
    name: "space_pairing_inspect",
    windowMs: 10 * 60 * 1000,
    maxRequests: 30,
  },
  spacePairingDecide: {
    name: "space_pairing_decide",
    windowMs: 10 * 60 * 1000,
    maxRequests: 20,
  },
  spacePairingStatus: {
    name: "space_pairing_status",
    windowMs: 5 * 60 * 1000,
    maxRequests: 180,
  },
  spaceLegacyClaim: {
    name: "space_legacy_claim",
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
  },
  spaceLocalImport: {
    name: "space_local_import",
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
  },
  adminLogin: {
    name: "admin_login",
    windowMs: 15 * 60 * 1000,
    maxRequests: 5,
  },
  supportAdmin: {
    name: "support_admin",
    windowMs: 15 * 60 * 1000,
    maxRequests: 60,
  },
  supportReport: {
    name: "support_report",
    windowMs: 15 * 60 * 1000,
    maxRequests: 3,
  },
  googleOAuthCode: {
    name: "google_oauth_code",
    windowMs: 15 * 60 * 1000,
    maxRequests: 20,
  },
  spacePersonalHistorySync: {
    name: "space_personal_history_sync",
    windowMs: 10 * 60 * 1000,
    maxRequests: 30,
  },
  spaceBackupRestore: {
    name: "space_backup_restore",
    // A maximum-size backup may require many bounded manifest, preflight and
    // restore calls. Keep a daily per-IP ceiling rather than blocking normal
    // large restores after only 120 requests.
    windowMs: 24 * 60 * 60 * 1000,
    maxRequests: 35000,
  },
} as const;

export function recoveryAuthRateLimitRule(slug: string): RateLimitRule {
  return {
    name: "recovery_auth",
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    keyFn: (request) => `${getTrustedClientIp(request)}:${slug}`,
  };
}
