import { pairingSecretSchema } from "../../../../src/shared/validation.ts";
import { completeDevicePairing } from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  appendSpaceSessionCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = pairingSecretSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: "Invalid pairing completion request." },
        400,
      );
    }
    const completed = await completeDevicePairing(
      context.env.DB,
      parsed.data.pairingSecret,
      readSpaceSessionCookie(context.request),
    );
    const headers = new Headers();
    if (completed.sessionToken && completed.sessionExpiresAt) {
      appendSpaceSessionCookie(
        context.request,
        headers,
        completed.sessionToken,
        completed.sessionExpiresAt,
      );
    }
    return jsonResponse(
      { space: completed.space, idempotentReplay: completed.idempotentReplay },
      200,
      headers,
    );
  } catch (error) {
    return handleRouteError(error);
  }
};
