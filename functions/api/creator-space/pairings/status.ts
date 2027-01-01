import { pairingSecretSchema } from "../../../../src/shared/validation.ts";
import { pollDevicePairingStatus } from "../../../../src/worker/creatorSpaceService.ts";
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
    RATE_LIMIT_RULES.spacePairingStatus,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = pairingSecretSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({ error: "Invalid pairing status request." }, 400);
    }
    const status = await pollDevicePairingStatus(
      context.env.DB,
      parsed.data.pairingSecret,
    );
    return jsonResponse(status);
  } catch (error) {
    return handleRouteError(error);
  }
};
