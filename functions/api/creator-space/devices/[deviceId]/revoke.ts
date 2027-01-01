import { deviceIdParamSchema } from "../../../../../src/shared/validation.ts";
import {
  requireSpaceSession,
  revokeSpaceDevice,
} from "../../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../../src/worker/env.ts";
import {
  appendClearSpaceSessionCookie,
  handleRouteError,
  jsonResponse,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../../src/worker/http.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const rawId = Array.isArray(context.params["deviceId"])
    ? context.params["deviceId"][0]
    : context.params["deviceId"];
  const idParsed = deviceIdParamSchema.safeParse(rawId);
  if (!idParsed.success) {
    return jsonResponse({ error: "Invalid device identifier." }, 400);
  }

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const result = await revokeSpaceDevice(
      context.env.DB,
      session,
      idParsed.data,
    );
    const headers = new Headers();
    if (result.revokedSelf) {
      appendClearSpaceSessionCookie(context.request, headers);
    }
    return jsonResponse(
      { revoked: true, revokedSelf: result.revokedSelf },
      200,
      headers,
    );
  } catch (error) {
    return handleRouteError(error);
  }
};
