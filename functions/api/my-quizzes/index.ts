import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readCreatorCookie,
  readSpaceSessionCookie,
} from "../../../src/worker/http.ts";
import { listCreatorQuizzes } from "../../../src/worker/quizService.ts";
import { enforceReadRateLimit } from "../../../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  try {
    const quizzes = await listCreatorQuizzes(
      context.env.DB,
      readCreatorCookie(context.request),
      readSpaceSessionCookie(context.request),
    );
    return jsonResponse({ quizzes });
  } catch (error) {
    return handleRouteError(error);
  }
};
