import {
  creatorSessionSchema,
  slugParamSchema,
} from "../../../../../src/shared/validation.ts";
import type { Env } from "../../../../../src/worker/env.ts";
import {
  appendCreatorCookie,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readCreatorCookie,
  verifySameOrigin,
} from "../../../../../src/worker/http.ts";
import { authenticateCreatorWithRecoveryCode } from "../../../../../src/worker/quizService.ts";
import {
  enforcePersistentRateLimit,
  recoveryAuthRateLimitRule,
} from "../../../../../src/worker/rateLimit.ts";
import { verifyTurnstileToken } from "../../../../../src/worker/turnstile.ts";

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

  // Validate slug BEFORE hitting persistent rate-limit storage.
  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    recoveryAuthRateLimitRule(slugParsed.data),
  );
  if (limited) return limited;

  try {
    const body = await parseJsonBody(context.request);
    const parsed = creatorSessionSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse({ error: "Enter a valid recovery code." }, 400);
    }

    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "recovery_unlock",
    );

    const session = await authenticateCreatorWithRecoveryCode(
      context.env.DB,
      slugParsed.data,
      parsed.data.recoveryCode,
      readCreatorCookie(context.request),
    );

    const headers = new Headers();
    appendCreatorCookie(
      context.request,
      headers,
      session.sessionToken,
      session.expiresAt,
    );
    return jsonResponse({ authenticated: true }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};
