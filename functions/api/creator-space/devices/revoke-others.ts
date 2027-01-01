import {
  requireSpaceSession,
  revokeOtherSpaceDevices,
} from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const result = await revokeOtherSpaceDevices(context.env.DB, session);
    return jsonResponse({ revokedCount: result.revokedCount });
  } catch (error) {
    return handleRouteError(error);
  }
};
