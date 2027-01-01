import { updateSpacePreferencesSchema } from "../../../src/shared/validation.ts";
import {
  requireSpaceSession,
  updateSpacePreferences,
} from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";

export const onRequestPatch: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = updateSpacePreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        { error: parsed.error.issues[0]?.message || "Invalid preferences." },
        400,
      );
    }
    const space = await updateSpacePreferences(
      context.env.DB,
      session,
      parsed.data,
    );
    return jsonResponse({ space });
  } catch (error) {
    return handleRouteError(error);
  }
};
