import { createCreatorSpaceSchema } from "../../../src/shared/validation.ts";
import {
  createCreatorSpace,
  getCreatorSpaceSummary,
  resolveSpaceSession,
} from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  appendSpaceSessionCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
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
    const session = await resolveSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    if (!session) {
      return jsonResponse({ authenticated: false, space: null }, 200);
    }
    const space = await getCreatorSpaceSummary(context.env.DB, session);
    return jsonResponse({ authenticated: true, space }, 200);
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
    RATE_LIMIT_RULES.createCreatorSpace,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = createCreatorSpaceSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid Creator Space settings.",
        },
        400,
      );
    }

    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "create_creator_space",
    );

    const created = await createCreatorSpace(
      context.env.DB,
      parsed.data,
      context.request.headers.get("User-Agent"),
    );

    const headers = new Headers();
    appendSpaceSessionCookie(
      context.request,
      headers,
      created.sessionToken,
      created.sessionExpiresAt,
    );

    return jsonResponse(
      {
        space: created.space,
        recoveryKey: created.recoveryKey,
      },
      201,
      headers,
    );
  } catch (error) {
    return handleRouteError(error);
  }
};
