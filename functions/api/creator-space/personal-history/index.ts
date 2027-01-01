import { personalHistorySyncSchema } from "../../../../src/shared/validation.ts";
import {
  listPersonalAttempts,
  requireSpaceSession,
  syncPersonalAttempts,
} from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
  enforceReadRateLimit,
} from "../../../../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(
    context.request,
    RATE_LIMIT_RULES.publicRead,
  );
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const url = new URL(context.request.url);
    const rawCursor = url.searchParams.get("after");
    const afterSequence =
      rawCursor === null
        ? 0
        : /^[0-9]+$/.test(rawCursor) &&
            Number.isSafeInteger(Number(rawCursor))
          ? Number(rawCursor)
          : null;
    if (afterSequence === null) {
      return jsonResponse({ error: "Invalid personal history cursor." }, 400);
    }
    const rawThrough = url.searchParams.get("through");
    const throughSequence =
      rawThrough === null
        ? undefined
        : /^[0-9]+$/.test(rawThrough) &&
            Number.isSafeInteger(Number(rawThrough))
          ? Number(rawThrough)
          : null;
    if (throughSequence === null) {
      return jsonResponse({ error: "Invalid personal history snapshot cursor." }, 400);
    }
    const result = await listPersonalAttempts(
      context.env.DB,
      session,
      afterSequence,
      100,
      throughSequence,
    );
    return jsonResponse(result);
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
    RATE_LIMIT_RULES.spacePersonalHistorySync,
  );
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = personalHistorySyncSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid personal attempt-history payload.",
        },
        400,
      );
    }
    const result = await syncPersonalAttempts(
      context.env.DB,
      session,
      parsed.data,
    );
    return jsonResponse(result);
  } catch (error) {
    return handleRouteError(error);
  }
};
