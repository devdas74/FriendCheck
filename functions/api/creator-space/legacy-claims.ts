import { legacyQuizClaimSchema } from "../../../src/shared/validation.ts";
import {
  claimLegacyQuizIntoSpace,
  requireSpaceSession,
} from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readCreatorCookie,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../src/worker/rateLimit.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.spaceLegacyClaim,
  );
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = legacyQuizClaimSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Provide a valid quiz link/code and confirm claiming.",
        },
        400,
      );
    }
    const result = await claimLegacyQuizIntoSpace(
      context.env.DB,
      session,
      parsed.data,
      readCreatorCookie(context.request),
    );
    return jsonResponse(result);
  } catch (error) {
    return handleRouteError(error);
  }
};
