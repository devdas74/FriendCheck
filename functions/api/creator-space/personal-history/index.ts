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
  parsePageQueryParam,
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
    const page = parsePageQueryParam(new URL(context.request.url));
    const result = await listPersonalAttempts(
      context.env.DB,
      session,
      page,
      50,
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
