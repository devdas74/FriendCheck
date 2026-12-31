import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cookieParser from "cookie-parser";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { verifyDatabaseHealth } from "./src/db/index.ts";
import {
  CREATOR_COOKIE_NAME,
  PARTICIPANT_COOKIE_NAME,
  generateOpaqueToken,
  hashToken,
  isSecureRequest,
} from "./src/server/crypto.ts";
import {
  createMemoryRateLimiter,
  createPersistentRateLimiter,
  getTrustedClientIp,
  verifySameOrigin,
} from "./src/server/rateLimit.ts";
import {
  AppHttpError,
  authenticateCreatorWithRecoveryCode,
  createQuizInDb,
  getCreatorDashboard,
  getCreatorQuizDetails,
  getParticipantOwnResult,
  getPublicQuizBySlug,
  getPublicQuizLeaderboard,
  listCreatorQuizzes,
  listPublicQuizzes,
  listIndexablePublicQuizzes,
  getPublicQuizSeoMetadata,
  revokeAllCreatorSessions,
  revokeCreatorSessionForSlug,
  restoreDeletedQuizWithRecoveryCode,
  purgeExpiredDeletedQuizzes,
  softDeleteQuizAsCreator,
  startPlaySession,
  submitQuizAttempt,
  updateQuizAsCreator,
} from "./src/server/quizService.ts";
import {
  buildCanonicalQuizUrl,
  submitIndexNowUrls,
} from "./src/server/indexnow.ts";
import {
  buildSitemapXml,
  renderNoIndexHtml,
  renderQuizSeoHtml,
  STATIC_SEO_PATHS,
} from "./src/server/seo.ts";
import {
  createQuizSchema,
  creatorSessionSchema,
  slugParamSchema,
  submitAttemptSchema,
  updateQuizSchema,
} from "./src/server/validation.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd = process.env["NODE_ENV"] === "production";
const port = Number(process.env["PORT"] || 3000);
const host = "0.0.0.0";

const PARTICIPANT_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
const CREATOR_COOKIE_PATH = "/api";

function setCreatorCookie(
  req: Request,
  res: Response,
  token: string,
  expires: Date,
) {
  res.cookie(CREATOR_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: CREATOR_COOKIE_PATH,
    expires,
  });
}

function ensureParticipantToken(req: Request, res: Response): string {
  const existing = req.cookies?.[PARTICIPANT_COOKIE_NAME];
  if (typeof existing === "string" && existing.length >= 16) {
    return existing;
  }
  const fresh = generateOpaqueToken();
  res.cookie(PARTICIPANT_COOKIE_NAME, fresh, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: "lax",
    path: "/api",
    maxAge: PARTICIPANT_COOKIE_MAX_AGE_MS,
  });
  return fresh;
}

function handleRouteError(res: Response, error: unknown) {
  if (error instanceof AppHttpError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  // Never expose internal exception messages, SQL errors, or stack traces to clients
  console.error("Unhandled API error:", error);
  res.status(500).json({
    error: "An unexpected server error occurred. Please try again later.",
  });
}

function parseSlugOrRespond(req: Request, res: Response): string | null {
  const parsed = slugParamSchema.safeParse(req.params["slug"]);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid quiz link." });
    return null;
  }
  return parsed.data;
}

function validateSlugParam(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const parsed = slugParamSchema.safeParse(req.params["slug"]);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid quiz link." });
    return;
  }
  req.params["slug"] = parsed.data;
  next();
}

function readCreatorCookie(req: Request): string | undefined {
  const val = req.cookies?.[CREATOR_COOKIE_NAME];
  return typeof val === "string" ? val : undefined;
}

function readParticipantCookieHash(req: Request): string | null {
  const val = req.cookies?.[PARTICIPANT_COOKIE_NAME];
  return typeof val === "string" && val.length >= 16 ? hashToken(val) : null;
}

async function startServer() {
  const app = express();

  app.disable("x-powered-by");
  // Trust the single immediate reverse proxy hop (Cloud Run / AI Studio) so req.ip
  // reads the proxy-appended client IP rather than client-spoofed leftmost headers.
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));
  app.use(cookieParser());

  // Opportunistic retention cleanup works on persistent and scale-to-zero hosts:
  // run once at startup and on the first request after each five-minute interval.
  let lastRetentionCleanupAt = 0;
  let retentionCleanupInFlight: Promise<void> | null = null;
  const runExpiredQuizPurge = async () => {
    if (retentionCleanupInFlight) return retentionCleanupInFlight;
    if (Date.now() - lastRetentionCleanupAt < 5 * 60 * 1000) return;
    lastRetentionCleanupAt = Date.now();
    retentionCleanupInFlight = (async () => {
      try {
        const deleted = await purgeExpiredDeletedQuizzes();
        if (deleted > 0) {
          console.log(
            `Permanently deleted ${deleted} expired FriendCheck quiz(es) in this cleanup batch.`,
          );
        }
      } catch (error) {
        console.error(
          "Expired quiz cleanup failed; it will retry on the next eligible pass:",
          error,
        );
      }
    })();
    try {
      await retentionCleanupInFlight;
    } finally {
      retentionCleanupInFlight = null;
    }
  };
  void runExpiredQuizPurge();
  app.use((_req, _res, next) => {
    void runExpiredQuizPurge();
    next();
  });
  const retentionTimer = setInterval(
    () => void runExpiredQuizPurge(),
    5 * 60 * 1000,
  );
  retentionTimer.unref();

  // Security headers for API and SPA responses
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    next();
  });

  // Never cache API responses containing dynamic quiz, session, or recovery data
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Handle malformed JSON bodies cleanly without leaking stack traces
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (
      err instanceof SyntaxError &&
      "status" in err &&
      (err as { status?: number }).status === 400
    ) {
      res.status(400).json({ error: "Invalid JSON request body." });
      return;
    }
    if (
      err &&
      typeof err === "object" &&
      "type" in err &&
      (err as { type?: string }).type === "entity.too.large"
    ) {
      res.status(413).json({ error: "Request payload is too large." });
      return;
    }
    next(err);
  });

  // Bounded in-memory limiter for high-frequency public reads
  const publicReadLimit = createMemoryRateLimiter({
    name: "public_read",
    windowMs: 60 * 1000,
    maxRequests: 120,
  });

  // PostgreSQL-backed persistent limiters for writes & auth so limits survive restarts
  const createQuizLimit = createPersistentRateLimiter({
    name: "create_quiz",
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
  });

  const startPlayLimit = createPersistentRateLimiter({
    name: "start_play",
    windowMs: 10 * 60 * 1000,
    maxRequests: 100,
  });

  const submitAttemptLimit = createPersistentRateLimiter({
    name: "submit_attempt",
    windowMs: 10 * 60 * 1000,
    maxRequests: 60,
  });

  const recoveryAuthLimit = createPersistentRateLimiter({
    name: "recovery_auth",
    windowMs: 15 * 60 * 1000,
    maxRequests: 12,
    keyFn: (req) =>
      `${getTrustedClientIp(req)}:${String(req.params["slug"] ?? "")}`,
  });

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/api/health/db", async (_req, res) => {
    try {
      const health = await verifyDatabaseHealth();
      res.json({
        status: health.connected ? "ok" : "error",
        database: health.database,
      });
    } catch {
      res.status(503).json({
        status: "error",
        error: "Database unavailable",
      });
    }
  });

  // Public Discover list: strictly returns explicitly public quizzes (isPublic = true)
  app.get("/api/quizzes", publicReadLimit, async (_req, res) => {
    try {
      const quizzes = await listPublicQuizzes(24);
      res.json({ quizzes });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Private My Quizzes list: strictly scoped to the caller's HttpOnly fc_creator cookie
  app.get("/api/my-quizzes", publicReadLimit, async (req, res) => {
    try {
      const quizzes = await listCreatorQuizzes(readCreatorCookie(req));
      res.json({ quizzes });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Sign out across all quizzes linked to this browser's creator cookie
  app.post("/api/my-quizzes/logout", verifySameOrigin, async (req, res) => {
    await revokeAllCreatorSessions(readCreatorCookie(req));
    res.clearCookie(CREATOR_COOKIE_NAME, {
      httpOnly: true,
      secure: isSecureRequest(req),
      sameSite: "lax",
      path: CREATOR_COOKIE_PATH,
    });
    res.json({ authenticated: false });
  });

  // Create quiz (default UI: 5 questions, server cap: 10). Returns recoveryCode ONCE.
  app.post(
    "/api/quizzes",
    verifySameOrigin,
    createQuizLimit,
    async (req, res) => {
      const parsed = createQuizSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          error: firstIssue?.message || "Invalid quiz payload.",
        });
        return;
      }

      try {
        const created = await createQuizInDb(
          parsed.data,
          readCreatorCookie(req),
        );
        setCreatorCookie(
          req,
          res,
          created.creatorSessionToken,
          created.creatorSessionExpiresAt,
        );
        if (created.quiz.isPublic) {
          void submitIndexNowUrls([buildCanonicalQuizUrl(created.quiz.slug)]);
        }

        res.status(201).json({
          quiz: created.quiz,
          sharePath: `/?quiz=${encodeURIComponent(created.quiz.slug)}`,
          recoveryCode: created.recoveryCode,
        });
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Public quiz fetch by opaque slug — strictly omits correctOptionIndex and note
  app.get("/api/quizzes/:slug", publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const quiz = await getPublicQuizBySlug(
        slug,
        readParticipantCookieHash(req),
      );
      if (!quiz) {
        res.status(404).json({ error: "Quiz not found." });
        return;
      }

      ensureParticipantToken(req, res);
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Public leaderboard for a quiz (ranked scores only; no individual answers)
  app.get(
    "/api/quizzes/:slug/leaderboard",
    publicReadLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      try {
        const leaderboard = await getPublicQuizLeaderboard(slug);
        res.json(leaderboard);
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Record server-authoritative quiz start timestamp (prevents duration tampering)
  app.post(
    "/api/quizzes/:slug/play",
    verifySameOrigin,
    startPlayLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      try {
        const participantToken = ensureParticipantToken(req, res);
        const session = await startPlaySession(
          slug,
          hashToken(participantToken),
        );
        res.json(session);
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Participant's own completed result (scoped strictly to fc_participant cookie)
  app.get("/api/quizzes/:slug/my-result", publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const result = await getParticipantOwnResult(
        slug,
        readParticipantCookieHash(req),
      );
      if (!result) {
        res
          .status(404)
          .json({ error: "No submission found for this browser." });
        return;
      }
      res.json({ result });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Explicitly restore a recently deleted quiz with its original recovery code.
  app.post(
    "/api/quizzes/:slug/restore",
    verifySameOrigin,
    validateSlugParam,
    recoveryAuthLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;
      const parsed = creatorSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid recovery code." });
        return;
      }
      try {
        const session = await restoreDeletedQuizWithRecoveryCode(
          slug,
          parsed.data.recoveryCode,
          readCreatorCookie(req),
        );
        setCreatorCookie(req, res, session.sessionToken, session.expiresAt);
        res.json({ restored: true });
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Unlock creator session using one-time recovery code (verified with scrypt + timingSafeEqual)
  app.post(
    "/api/quizzes/:slug/creator/session",
    verifySameOrigin,
    validateSlugParam,
    recoveryAuthLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      const parsed = creatorSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Enter a valid recovery code." });
        return;
      }

      try {
        const session = await authenticateCreatorWithRecoveryCode(
          slug,
          parsed.data.recoveryCode,
          readCreatorCookie(req),
        );
        setCreatorCookie(req, res, session.sessionToken, session.expiresAt);
        res.json({ authenticated: true });
      } catch (error) {
        handleRouteError(res, error);
      }
    },
  );

  // Revoke creator access for this specific quiz only
  app.post(
    "/api/quizzes/:slug/creator/logout",
    verifySameOrigin,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      await revokeCreatorSessionForSlug(slug, readCreatorCookie(req));
      res.json({ authenticated: false });
    },
  );

  // Protected creator quiz details (includes questions, answer keys, lock status)
  app.get("/api/quizzes/:slug/creator", publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const quiz = await getCreatorQuizDetails(slug, readCreatorCookie(req));
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Protected full creator dashboard (stats, leaderboard, participants & answers)
  app.get("/api/quizzes/:slug/dashboard", publicReadLimit, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    const rawPage = req.query["page"];
    let page = 1;
    if (rawPage !== undefined) {
      if (typeof rawPage !== "string" || !/^[0-9]+$/.test(rawPage)) {
        res.status(400).json({ error: "Invalid participant page." });
        return;
      }
      page = Number(rawPage);
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
        res.status(400).json({ error: "Invalid participant page." });
        return;
      }
    }

    try {
      const dashboard = await getCreatorDashboard(
        slug,
        readCreatorCookie(req),
        page,
      );
      res.json(dashboard);
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Protected presentation/visibility/close/question update (questions locked after first submission)
  app.patch("/api/quizzes/:slug", verifySameOrigin, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    const parsed = updateQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      res
        .status(400)
        .json({ error: firstIssue?.message || "Invalid update payload." });
      return;
    }

    try {
      const currentQuiz = await getCreatorQuizDetails(
        slug,
        readCreatorCookie(req),
      );
      const quiz = await updateQuizAsCreator(
        slug,
        readCreatorCookie(req),
        parsed.data,
      );
      if (currentQuiz.isPublic || quiz.isPublic) {
        void submitIndexNowUrls([buildCanonicalQuizUrl(slug)]);
      }
      res.json({ quiz });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Protected soft-delete (marks deleted_at and revokes creator sessions for the quiz)
  app.delete("/api/quizzes/:slug", verifySameOrigin, async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;

    try {
      const currentQuiz = await getCreatorQuizDetails(
        slug,
        readCreatorCookie(req),
      );
      await softDeleteQuizAsCreator(slug, readCreatorCookie(req));
      if (currentQuiz.isPublic) {
        void submitIndexNowUrls([buildCanonicalQuizUrl(slug)]);
      }
      res.json({ deleted: true });
    } catch (error) {
      handleRouteError(res, error);
    }
  });

  // Server-side scoring, server-computed duration, & atomic quiz lock on first submission
  app.post(
    "/api/quizzes/:slug/attempts",
    verifySameOrigin,
    submitAttemptLimit,
    async (req, res) => {
      const slug = parseSlugOrRespond(req, res);
      if (!slug) return;

      const parsed = submitAttemptSchema.safeParse(req.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        res.status(400).json({
          error: firstIssue?.message || "Invalid quiz submission.",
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

  // SEO endpoints run before static assets and the SPA catch-all.
  const seoTemplatePath = isProd
    ? path.resolve(__dirname, "dist/index.html")
    : path.resolve(__dirname, "index.html");

  app.get("/sitemap.xml", async (_req, res) => {
    try {
      const publicQuizzes = await listIndexablePublicQuizzes();
      const entries = [
        ...STATIC_SEO_PATHS.map((pagePath) => ({ path: pagePath })),
        ...publicQuizzes.map((quiz) => ({
          path: "/quizzes/" + encodeURIComponent(quiz.slug) + "/",
          lastModified: quiz.updatedAt,
        })),
      ];
      res.type("application/xml").send(buildSitemapXml(entries));
    } catch (error) {
      console.error("Sitemap generation failed:", error);
      res
        .status(503)
        .type("text/plain")
        .send("Sitemap temporarily unavailable.");
    }
  });

  app.get("/quizzes/:slug", async (req, res) => {
    const slug = parseSlugOrRespond(req, res);
    if (!slug) return;
    try {
      const quiz = await getPublicQuizSeoMetadata(slug);
      if (!quiz) {
        res.status(404).type("text/plain").send("Quiz not found.");
        return;
      }
      const template = await readFile(seoTemplatePath, "utf8");
      res
        .type("html")
        .send(renderQuizSeoHtml(template, quiz, req.query["manage"] === "1"));
    } catch (error) {
      console.error("Quiz SEO page rendering failed:", error);
      res
        .status(503)
        .type("text/plain")
        .send("Quiz page temporarily unavailable.");
    }
  });

  // Keep legacy query links working, but never index private or deleted quizzes.
  app.get("/", async (req, res, next) => {
    const rawSlug = req.query["quiz"];
    if (typeof rawSlug !== "string") {
      next();
      return;
    }
    try {
      const parsed = slugParamSchema.safeParse(rawSlug);
      const quiz = parsed.success
        ? await getPublicQuizSeoMetadata(parsed.data)
        : null;
      const template = await readFile(seoTemplatePath, "utf8");
      res
        .type("html")
        .send(
          quiz
            ? renderQuizSeoHtml(template, quiz, req.query["manage"] === "1")
            : renderNoIndexHtml(template),
        );
    } catch (error) {
      console.error("Legacy quiz SEO rendering failed:", error);
      res
        .status(503)
        .type("text/plain")
        .send("Quiz page temporarily unavailable.");
    }
  });

  // Unknown API route JSON 404 (never fall through to SPA index.html)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("{*splat}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // Final Express error handler guarantees safe generic 500 JSON responses
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error("Unhandled server error:", err);
    if (res.headersSent) return;
    if (req.path.startsWith("/api")) {
      res.status(500).json({
        error: "An unexpected server error occurred. Please try again later.",
      });
      return;
    }
    res.status(500).send("An unexpected server error occurred.");
  });

  app.listen(port, host, () => {
    console.log(`FriendCheck server listening on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
