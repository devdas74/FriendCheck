import { spaceRecoverSchema } from "../../../../src/shared/validation.ts";
import { recoverCreatorSpace } from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  appendSpaceSessionCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../src/worker/rateLimit.ts";
import { verifyTurnstileToken } from "../../../../src/worker/turnstile.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.spaceRecover,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = spaceRecoverSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message || "Invalid recovery key." },
        400,
      );
    }

    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "creator_space_recover",
    );

    const recovered = await recoverCreatorSpace(
      context.env.DB,
      parsed.data,
      context.request.headers.get("User-Agent"),
    );

    const headers = new Headers();
    appendSpaceSessionCookie(
      context.request,
      headers,
      recovered.sessionToken,
      recovered.sessionExpiresAt,
    );

    return jsonResponse({ space: recovered.space }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
