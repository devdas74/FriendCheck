import {
  AppHttpError,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../../../src/worker/http.ts";
import type { Env, PagesContext } from "../../../../../src/worker/env.ts";
import { isAdminSessionAuthorized } from "../../../../../src/worker/adminAuth.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../../../src/worker/rateLimit.ts";
import { z } from "zod";

async function isAuthorized(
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

async function requireAdmin(context: PagesContext): Promise<Response | null> {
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
    !(await isAuthorized(context.request, context.env.SUPPORT_ADMIN_KEY))
  ) {
    const configured = Boolean(
      context.env.ADMIN_ACCESS_KEY || context.env.SUPPORT_ADMIN_KEY,
    );
    return jsonResponse(
      {
        error: configured
          ? "Administrator authentication failed."
          : "Support inbox is not configured.",
      },
      configured ? 401 : 503,
    );
  }
  return null;
}

export const onRequestPatch: PagesFunction<Env> = async (
  context: PagesContext,
) => {
  try {
    const denied = await requireAdmin(context);
    if (denied) return denied;
    const originError = verifySameOrigin(context.request);
    if (originError) return originError;
    const reportId = context.params.reportId;
    if (typeof reportId !== "string" || !/^[0-9a-f-]{36}$/i.test(reportId))
      throw new AppHttpError(400, "Invalid report reference.");
    const raw = await parseJsonBody(context.request);
    const parsed = z
      .object({
        status: z.enum(["new", "investigating", "resolved", "closed"]),
      })
      .strict()
      .safeParse(raw);
    if (!parsed.success) throw new AppHttpError(400, "Invalid report status.");
    const result = await context.env.DB.prepare(
      "UPDATE support_reports SET status = ?1, updated_at = ?2 WHERE id = ?3",
    )
      .bind(parsed.data.status, Date.now(), reportId)
      .run();
    if (!result.meta.changes) throw new AppHttpError(404, "Report not found.");
    return jsonResponse({ updated: true });
  } catch (error) {
    return handleRouteError(error);
  }
};

export const onRequestDelete: PagesFunction<Env> = async (
  context: PagesContext,
) => {
  try {
    const denied = await requireAdmin(context);
    if (denied) return denied;
    const originError = verifySameOrigin(context.request);
    if (originError) return originError;
    const reportId = context.params.reportId;
    if (typeof reportId !== "string" || !/^[0-9a-f-]{36}$/i.test(reportId))
      throw new AppHttpError(400, "Invalid report reference.");
    const result = await context.env.DB.prepare(
      "DELETE FROM support_reports WHERE id = ?1",
    )
      .bind(reportId)
      .run();
    if (!result.meta.changes) throw new AppHttpError(404, "Report not found.");
    return jsonResponse({ deleted: true });
  } catch (error) {
    return handleRouteError(error);
  }
};
