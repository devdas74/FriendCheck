import { reportProblemSchema } from "../../../src/shared/validation.ts";
import {
  AppHttpError,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../src/worker/rateLimit.ts";
import { verifyTurnstileToken } from "../../../src/worker/turnstile.ts";
import type { Env, PagesContext } from "../../../src/worker/env.ts";

export const onRequestPost: PagesFunction<Env> = async (
  context: PagesContext,
) => {
  try {
    const originError = verifySameOrigin(context.request);
    if (originError) return originError;
    const limited = await enforcePersistentRateLimit(
      context.env.DB,
      context.request,
      RATE_LIMIT_RULES.supportReport,
    );
    if (limited) return limited;

    const raw = await parseJsonBody(context.request);
    const parsed = reportProblemSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppHttpError(
        400,
        parsed.error.issues[0]?.message ?? "Please check the report details.",
      );
    }
    await verifyTurnstileToken(
      context.env,
      context.request,
      parsed.data.turnstileToken,
      "support_report",
    );

    const id = crypto.randomUUID();
    const now = Date.now();
    await context.env.DB.prepare(
      "INSERT INTO support_reports (id, category, description, email, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'new', ?5, ?5)",
    )
      .bind(
        id,
        parsed.data.category,
        parsed.data.description,
        parsed.data.email ?? null,
        now,
      )
      .run();

    return jsonResponse(
      {
        submitted: true,
        reference: id.replace(/-/g, "").slice(0, 12).toUpperCase(),
      },
      201,
    );
  } catch (error) {
    return handleRouteError(error);
  }
};
