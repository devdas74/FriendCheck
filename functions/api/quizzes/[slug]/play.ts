import { slugParamSchema } from "../../../../src/shared/validation.ts";
import { hashToken } from "../../../../src/worker/crypto.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  ensureParticipantCookie,
  handleRouteError,
  jsonResponse,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import { startPlaySession } from "../../../../src/worker/quizService.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../src/worker/rateLimit.ts";

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const parsed = slugParamSchema.safeParse(raw);
  if (!parsed.success) {
    return jsonResponse({ error: "Invalid quiz link." }, 400);
  }

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.startPlay,
  );
  if (limited) return limited;

  try {
    const headers = new Headers();
    const participantToken = ensureParticipantCookie(context.request, headers);
    const session = await startPlaySession(
      context.env.DB,
      parsed.data,
      await hashToken(participantToken),
    );
    return jsonResponse(session, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
