import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyDatabaseHealth } from './src/db/index.ts';
import {
  CREATOR_COOKIE_NAME,
  PARTICIPANT_COOKIE_NAME,
  generateOpaqueToken,
  hashToken,
  isSecureRequest,
} from './src/server/crypto.ts';
import {
  createRateLimiter,
  getClientKey,
  verifySameOrigin,
} from './src/server/rateLimit.ts';
import {
  AppHttpError,
  authenticateCreatorWithRecoveryCode,
  createQuizInDb,
  getCreatorQuizDetails,
  getPublicQuizBySlug,
  listPublicQuizzes,
  revokeCreatorSessionToken,
  submitQuizAttempt,
  updateQuizAsCreator,
} from './src/server/quizService.ts';
import {
  createQuizSchema,
  creatorSessionSchema,
  slugParamSchema,
  submitAttemptSchema,
  updateQuizSchema,
} from './src/server/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd = process.env['NODE_ENV'] === 'production';
const port = Number(process.env['PORT'] || 3000);
const host = '0.0.0.0';

const PARTICIPANT_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

function creatorCookiePath(slug: string): string {
  return `/api/quizzes/${encodeURIComponent(slug)}`;
}

function setCreatorCookie(req: Request, res: Response, slug: string, token: string, expires: Date) {
  res.cookie(CREATOR_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
    path: creatorCookiePath(slug),
    expires,
  });
}

function ensureParticipantToken(req: Request, res: Response): string {
  const existing = req.cookies?.[PARTICIPANT_COOKIE_NAME];
  if (typeof existing === 'string' && existing.length >= 16) {
    return existing;
  }
  const fresh = generateOpaqueToken();
  res.cookie(PARTICIPANT_COOKIE_NAME, fresh, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
    path: '/api',
    maxAge: PARTICIPANT_COOKIE_MAX_AGE_MS,
  });
  return fresh;
}

function handleRouteError(res: Response, error: unknown) {
  if (error instanceof AppHttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  const message =
    error instanceof Error ? error.message : 'Something went wrong. Please try again.';
  res.status(500).json({ error: message });
}

function parseSlugOrRespond(req: Request, res: Response): string | null {
  const parsed = slugParamSchema.safeParse(req.params['slug']);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid quiz link.' });
    return null;
  }
  return parsed.data;
}

function readCreatorCookie(req: Request): string | undefined {
  const val = req.cookies?.[CREATOR_COOKIE_NAME];
  return typeof val === 'string' ? val : undefined;
}

async function startServer() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());

  // Security headers for API and SPA responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Never cache API responses containing dynamic quiz, session, or recovery data
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Handle malformed JSON bodies cleanly without leaking stack traces
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err instanceof SyntaxError &&
      'status' in err &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    next(err);
  });

  const publicReadLimit = createRateLimiter({
    name: 'public_read',
    windowMs: 60 * 1000,
    maxRequests: 120,
  });

  const createQuizLimit = createRateLimiter({
    name: 'create_quiz',
    windowMs: 15 * 60 * 1000,
    maxRequests: 25,
  });

  const submitAttemptLimit = createRateLimiter({
    name: 'submit_attempt',
    windowMs: 10 * 60 * 1000,
    maxRequests: 40,
  });

  const recoveryAuthLimit = createRateLimiter({
    name: 'recovery_auth',
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    keyFn: (req) => `${getClientKey(req)}:${String(req.params['slug'] ?? '')}`,
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/health/db', async (_req, res) => {
    try {
      const health = await verifyDatabaseHealth();
      res.json({
        status: health.connected ? 'ok' : 'error',
        database: health.database,
      });
    } catch {
      res.status(503).json({
        status: 'error',
        error: 'Database unavailable',
      });
    }
  });

  // List recent public quizzes (no answer keys, no notes, no recovery hashes)
  app.get('/api/quizzes', publicReadLimit, async (_req, res) => {
    try {
      const quizzes = await listPublicQuizzes(24);
      res.json({ quizzes });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Create quiz (default UI: 5 questions, server cap: 10). Returns recoveryCode ONCE.
  app.post('/api/quizzes', verifySameOrigin, createQuizLimit, async (req, res) => {
    const parsed = createQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res.status(400).json({
        error: firstIssue?.message || 'Invalid quiz payload.',
      });
      return;
    }

    try {
      const created = await createQuizInDb(parsed.data);
      setCreatorCookie(
        req,
        res,
        created.quiz.slug,
        created.creatorSessionToken,
        created.creatorSessionExpiresAt,
      );

      res.status(201).json({
        quiz: created.quiz,
        sharePath: `/?quiz=${encodeURIComponent(created.quiz.slug)}`,
        recoveryCode: created.recoveryCode,
      });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Public quiz fetch by opaque slug — strictly omits correctOptionIndex and note
  app.get('/api/quizzes/:slug', publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const rawParticipant = req.cookies?.[PARTICIPANT_COOKIE_NAME];
      const participantHash =
        typeof rawParticipant === 'string' && rawParticipant.length >= 16
          ? hashToken(rawParticipant)
          : null;

      const quiz = await getPublicQuizBySlug(slug, participantHash);
      if (!quiz) {
        res.status(404).json({ error: 'Quiz not found.' });
        return;
      }

      ensureParticipantToken(req, res);
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Unlock creator session using one-time recovery code (verified with scrypt + timingSafeEqual)
  app.post(
    '/api/quizzes/:slug/creator/session',
    verifySameOrigin,
    recoveryAuthLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      const parsed = creatorSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Enter a valid recovery code.' });
        return;
      }

      try {
        const session = await authenticateCreatorWithRecoveryCode(
          slug,
          parsed.data.recoveryCode,
        );
        setCreatorCookie(req, res, slug, session.sessionToken, session.expiresAt);
        res.json({ authenticated: true });
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  app.post(
    '/api/quizzes/:slug/creator/logout',
    verifySameOrigin,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      await revokeCreatorSessionToken(readCreatorCookie(req));
      res.clearCookie(CREATOR_COOKIE_NAME, {
        httpOnly: true,
        secure: isSecureRequest(req),
        sameSite: 'lax',
        path: creatorCookiePath(slug),
      });
      res.json({ authenticated: false });
    },
  );

  // Protected creator quiz details (includes questions, answer keys, lock status)
  app.get('/api/quizzes/:slug/creator', publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const quiz = await getCreatorQuizDetails(slug, readCreatorCookie(req));
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Protected presentation/question update (questions locked atomically after first submission)
  app.patch('/api/quizzes/:slug', verifySameOrigin, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    const parsed = updateQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res.status(400).json({ error: firstIssue?.message || 'Invalid update payload.' });
      return;
    }

    try {
      const quiz = await updateQuizAsCreator(slug, readCreatorCookie(req), parsed.data);
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Server-side scoring & atomic quiz lock on first submission
  app.post(
    '/api/quizzes/:slug/attempts',
    verifySameOrigin,
    submitAttemptLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      const parsed = submitAttemptSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          error: firstIssue?.message || 'Invalid quiz submission.',
        });
        return;
      }

      try {
        const participantToken = ensureParticipantToken(req, res);
        const result = await submitQuizAttempt(
          slug,
          hashToken(participantToken),
          parsed.data,
        );
        res.status(201).json({ result });
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Unknown API route JSON 404 (never fall through to SPA index.html)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, host, () => {
    console.log(`FriendCheck server listening on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
