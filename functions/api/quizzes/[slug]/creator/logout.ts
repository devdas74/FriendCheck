import { slugParamSchema } from "../../../../../src/shared/validation.ts";
import type { Env } from "../../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readCreatorCookie,
  verifySameOrigin,
} from "../../../../../src/worker/http.ts";
import { revokeCreatorSessionForSlug } from "../../../../../src/worker/quizService.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const slugParsed = slugParamSchema.safeParse(raw);
  if (!slugParsed.success) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    await revokeCreatorSessionForSlug(
      context.env.DB,
      slugParsed.data,
      readCreatorCookie(context.request),
    );
    return jsonResponse({ authenticated: false });
  } catch (error) {
    return handleRouteError(error);
  }
};
