import { startPairingSchema } from "../../../../src/shared/validation.ts";
import { startDevicePairing } from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../src/worker/rateLimit.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.spacePairingStart,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = startPairingSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error: parsed.error.issues[0]?.message || "Invalid pairing request.",
        },
        400,
      );
    }
    const pairing = await startDevicePairing(
      context.env.DB,
      parsed.data,
      context.request.headers.get("User-Agent"),
    );
    return jsonResponse(pairing, 201);
  } catch (error) {
    return handleRouteError(error);
  }
};
