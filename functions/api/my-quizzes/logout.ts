import type { Env } from "../../../src/worker/env.ts";
import {
  appendClearCreatorCookie,
  handleRouteError,
  jsonResponse,
  readCreatorCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import { revokeAllCreatorSessions } from "../../../src/worker/quizService.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  try {
    await revokeAllCreatorSessions(
      context.env.DB,
      readCreatorCookie(context.request),
    );
    const headers = new Headers();
    appendClearCreatorCookie(context.request, headers);
    return jsonResponse({ authenticated: false }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
