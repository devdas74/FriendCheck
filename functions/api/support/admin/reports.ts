import {
  AppHttpError,
  handleRouteError,
  jsonResponse,
} from "../../../../src/worker/http.ts";
import type { Env, PagesContext } from "../../../../src/worker/env.ts";
import { isAdminSessionAuthorized } from "../../../../src/worker/adminAuth.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../src/worker/rateLimit.ts";

async function authorized(
  request: Request,
  expected: string | undefined,
): Promise<boolean> {
  if (!expected || expected.length < 32) return false;
  const header = request.headers.get("Authorization") ?? "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!supplied || supplied.length > 512) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

export { authorized as isSupportAdminAuthorized };

export const onRequestGet: PagesFunction<Env> = async (
  context: PagesContext,
) => {
  try {
    const limited = await enforcePersistentRateLimit(
      context.env.DB,
      context.request,
      RATE_LIMIT_RULES.supportAdmin,
    );
    if (limited) return limited;
    const siteAdmin = await isAdminSessionAuthorized(
      context.request,
      context.env.ADMIN_ACCESS_KEY,
    );
    if (
      !siteAdmin &&
      !(await authorized(context.request, context.env.SUPPORT_ADMIN_KEY))
    ) {
      const configured = Boolean(
        context.env.ADMIN_ACCESS_KEY || context.env.SUPPORT_ADMIN_KEY,
      );
      throw new AppHttpError(
        configured ? 401 : 503,
        configured
          ? "Administrator authentication failed."
          : "Support inbox is not configured.",
      );
    }
    const rows = await context.env.DB.prepare(
      "SELECT id, category, description, email, status, created_at AS createdAt, updated_at AS updatedAt FROM support_reports ORDER BY created_at DESC LIMIT 100",
    ).all<Record<string, unknown>>();
    return jsonResponse({ reports: rows.results ?? [] });
  } catch (error) {
    return handleRouteError(error);
  }
};
