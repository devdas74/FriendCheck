import {
  slugParamSchema,
  submitAttemptSchema,
} from "../../../../src/shared/validation.ts";
import { hashToken } from "../../../../src/worker/crypto.ts";
import type { Env } from "../../../../src/worker/env.ts";
import {
  ensureParticipantCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../../src/worker/http.ts";
import { submitQuizAttempt } from "../../../../src/worker/quizService.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../src/worker/rateLimit.ts";
import { verifyTurnstileToken } from "../../../../src/worker/turnstile.ts";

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

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.submitAttempt,
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = submitAttemptSchema.safeParse(body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return jsonResponse(
        { error: firstIssue?.message || "Invalid quiz submission." },
        400,
      );
    }

    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "submit_attempt",
    );

    const headers = new Headers();
    const participantToken = ensureParticipantCookie(context.request, headers);
    const result = await submitQuizAttempt(
      context.env.DB,
      slugParsed.data,
      await hashToken(participantToken),
      parsed.data,
    );

    return jsonResponse({ result }, 201, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
