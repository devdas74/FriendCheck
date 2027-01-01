import {
  listSpaceQuizzes,
  requireSpaceSession,
} from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readSpaceSessionCookie,
} from "../../../src/worker/http.ts";
import { enforceReadRateLimit } from "../../../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const quizzes = await listSpaceQuizzes(context.env.DB, session);
    return jsonResponse({ quizzes });
  } catch (error) {
    return handleRouteError(error);
  }
};
