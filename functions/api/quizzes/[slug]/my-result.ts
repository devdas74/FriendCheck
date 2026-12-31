import { slugParamSchema } from "../../../../src/shared/validation.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  readParticipantCookieHash,
} from "../../../../src/worker/http.ts";
import { getParticipantOwnResult } from "../../../../src/worker/quizService.ts";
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
    const participantHash = await readParticipantCookieHash(context.request);
    const result = await getParticipantOwnResult(
      context.env.DB,
      parsed.data,
      participantHash,
    );
    if (!result) {
      return jsonResponse(
        { error: "No submission found for this browser." },
        404,
      );
    }
    return jsonResponse({ result });
  } catch (error) {
    return handleRouteError(error);
  }
};
