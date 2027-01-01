import { slugParamSchema } from "../../../../src/shared/validation.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parsePageQueryParam,
  readCreatorCookie,
  readSpaceSessionCookie,
} from "../../../../src/worker/http.ts";
import { getCreatorDashboard } from "../../../../src/worker/quizService.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const slugParsed = slugParamSchema.safeParse(raw);
  if (!slugParsed.success) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const url = new URL(context.request.url);
    const page = parsePageQueryParam(url);
    const dashboard = await getCreatorDashboard(
      context.env.DB,
      slugParsed.data,
      readCreatorCookie(context.request),
      page,
      readSpaceSessionCookie(context.request),
    );
    return jsonResponse(dashboard);
  } catch (error) {
    return handleRouteError(error);
  }
};
