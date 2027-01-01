import {
  deviceIdParamSchema,
  renameDeviceSchema,
} from "../../../../../src/shared/validation.ts";
import {
  renameSpaceDevice,
  requireSpaceSession,
} from "../../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../../../src/worker/http.ts";

export const onRequestPatch: PagesFunction<Env> = async (context) => {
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
    const body = await parseJsonBody(context.request);
    const parsed = renameDeviceSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message || "Invalid device label." },
        400,
      );
    }
    const device = await renameSpaceDevice(
      context.env.DB,
      session,
      idParsed.data,
      parsed.data.label,
    );
    return jsonResponse({ device });
  } catch (error) {
    return handleRouteError(error);
  }
};
