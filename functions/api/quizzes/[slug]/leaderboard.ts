import { slugParamSchema } from "../../../../src/shared/validation.ts";
import type { Env } from "../../../../src/worker/env.ts";
import { handleRouteError, jsonResponse } from "../../../../src/worker/http.ts";
import { getPublicQuizLeaderboard } from "../../../../src/worker/quizService.ts";
import { enforceReadRateLimit } from "../../../../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const parsed = slugParamSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  try {
    const leaderboard = await getPublicQuizLeaderboard(
      context.env.DB,
      parsed.data,
    );
    return jsonResponse(leaderboard);
  } catch (error) {
    return handleRouteError(error);
  }
};
