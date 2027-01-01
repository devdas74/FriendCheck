import { localImportSchema } from "../../../../src/shared/validation.ts";
import {
  importLocalDataIntoSpace,
  requireSpaceSession,
} from "../../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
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
    RATE_LIMIT_RULES.spaceLocalImport,
  );
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = localImportSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid browser-local import payload.",
        },
        400,
      );
    }
    const summary = await importLocalDataIntoSpace(
      context.env.DB,
      session,
      parsed.data,
    );
    return jsonResponse(summary);
  } catch (error) {
    return handleRouteError(error);
  }
};
