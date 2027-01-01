import { buildCanonicalQuizUrl } from "../../../src/shared/indexnow.ts";
import { resolveSiteOrigin } from "../../../src/shared/seo.ts";
import { createQuizSchema } from "../../../src/shared/validation.ts";
import { resolveSpaceSession } from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  appendCreatorCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readCreatorCookie,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import { submitIndexNowUrls } from "../../../src/worker/indexnow.ts";
import {
  createQuizInDb,
  listPublicQuizzes,
} from "../../../src/worker/quizService.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
  enforceReadRateLimit,
} from "../../../src/worker/rateLimit.ts";
import { verifyTurnstileToken } from "../../../src/worker/turnstile.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  try {
    const quizzes = await listPublicQuizzes(context.env.DB, 24);
    return jsonResponse({ quizzes });
  } catch (error) {
    return handleRouteError(error);
  }
};

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.createQuiz,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = createQuizSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonResponse(
        { error: firstIssue?.message || "Invalid quiz payload." },
        400,
      );
    }

    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "create_quiz",
    );

    const spaceSession = await resolveSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const created = await createQuizInDb(
      context.env.DB,
      parsed.data,
      readCreatorCookie(context.request),
      spaceSession?.spaceId,
    );

    const headers = new Headers();
    appendCreatorCookie(
      context.request,
      headers,
      created.creatorSessionToken,
      created.creatorSessionExpiresAt,
    );

    if (created.quiz.isPublic) {
      const origin = resolveSiteOrigin(context.env.SITE_ORIGIN);
      context.waitUntil(
        submitIndexNowUrls(context.env, [
          buildCanonicalQuizUrl(created.quiz.slug, origin),
        ]),
      );
    }

    return jsonResponse(
      {
        quiz: created.quiz,
        sharePath: `/?quiz=${encodeURIComponent(created.quiz.slug)}`,
        recoveryCode: created.recoveryCode,
      },
      201,
      headers,
    );
  } catch (error) {
    return handleRouteError(error);
  }
};
