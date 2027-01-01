import { revokeAllDevicesSchema } from "../../../../src/shared/validation.ts";
import {
  requireSpaceSession,
  revokeAllSpaceDevices,
} from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  appendClearSpaceSessionCookie,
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
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = revokeAllDevicesSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: "Confirm revocation of all linked devices to continue." },
        400,
      );
    }
    const result = await revokeAllSpaceDevices(context.env.DB, session);
    const headers = new Headers();
    appendClearSpaceSessionCookie(context.request, headers);
    return jsonResponse({ revokedCount: result.revokedCount }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
