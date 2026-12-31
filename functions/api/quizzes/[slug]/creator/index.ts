import { slugParamSchema } from "../../../../../src/shared/validation.ts";
import type { Env } from "../../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readCreatorCookie,
} from "../../../../../src/worker/http.ts";
import { getCreatorQuizDetails } from "../../../../../src/worker/quizService.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const slugParsed = slugParamSchema.safeParse(raw);
  if (!slugParsed.success) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const quiz = await getCreatorQuizDetails(
      context.env.DB,
      slugParsed.data,
      readCreatorCookie(context.request),
    );
    return jsonResponse({ quiz });
  } catch (error) {
    return handleRouteError(error);
  }
};
