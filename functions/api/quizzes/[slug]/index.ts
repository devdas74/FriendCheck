import { buildCanonicalQuizUrl } from "../../../../src/shared/indexnow.ts";
import { resolveSiteOrigin } from "../../../../src/shared/seo.ts";
import {
  slugParamSchema,
  updateQuizSchema,
} from "../../../../src/shared/validation.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  ensureParticipantCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readCreatorCookie,
  readParticipantCookieHash,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import { submitIndexNowUrls } from "../../../../src/worker/indexnow.ts";
import {
  getCreatorQuizDetails,
  getPublicQuizBySlug,
  softDeleteQuizAsCreator,
  updateQuizAsCreator,
} from "../../../../src/worker/quizService.ts";
import { enforceReadRateLimit } from "../../../../src/worker/rateLimit.ts";

function parseSlug(
  params: Record<string, string | string[] | undefined>,
): string | null {
  const raw = Array.isArray(params["slug"])
    ? params["slug"][0]
    : params["slug"];
  const parsed = slugParamSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  const slug = parseSlug(context.params);
  if (!slug) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const participantHash = await readParticipantCookieHash(context.request);
    const quiz = await getPublicQuizBySlug(
      context.env.DB,
      slug,
      participantHash,
    );
    if (!quiz) {
      return jsonResponse({ error: "Quiz not found." }, 404);
    }

    const headers = new Headers();
    ensureParticipantCookie(context.request, headers);
    return jsonResponse({ quiz }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};

export const onRequestPatch: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const slug = parseSlug(context.params);
  if (!slug) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const body = await parseJsonBody(context.request);
    const parsed = updateQuizSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonResponse(
        { error: firstIssue?.message || "Invalid update payload." },
        400,
      );
    }

    const creatorToken = readCreatorCookie(context.request);
    const spaceToken = readSpaceSessionCookie(context.request);
    const currentQuiz = await getCreatorQuizDetails(
      context.env.DB,
      slug,
      creatorToken,
      spaceToken,
    );
    const quiz = await updateQuizAsCreator(
      context.env.DB,
      slug,
      creatorToken,
      parsed.data,
      spaceToken,
    );

    if (currentQuiz.isPublic || quiz.isPublic) {
      const origin = resolveSiteOrigin(context.env.SITE_ORIGIN);
      context.waitUntil(
        submitIndexNowUrls(context.env, [buildCanonicalQuizUrl(slug, origin)]),
      );
    }

    return jsonResponse({ quiz });
  } catch (error) {
    return handleRouteError(error);
  }
};

export const onRequestDelete: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const slug = parseSlug(context.params);
  if (!slug) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const creatorToken = readCreatorCookie(context.request);
    const spaceToken = readSpaceSessionCookie(context.request);
    const currentQuiz = await getCreatorQuizDetails(
      context.env.DB,
      slug,
      creatorToken,
      spaceToken,
    );
    await softDeleteQuizAsCreator(
      context.env.DB,
      slug,
      creatorToken,
      spaceToken,
    );

    if (currentQuiz.isPublic) {
      const origin = resolveSiteOrigin(context.env.SITE_ORIGIN);
      context.waitUntil(
        submitIndexNowUrls(context.env, [buildCanonicalQuizUrl(slug, origin)]),
      );
    }

    return jsonResponse({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
};
