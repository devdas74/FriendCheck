import { z } from "zod";
import {
  appendAdminSessionCookie,
  appendClearAdminSessionCookie,
  createAdminSessionToken,
  isAdminSessionAuthorized,
  verifyAdminAccessKey,
} from "../../../src/worker/adminAuth.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  AppHttpError,
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import {
  enforcePersistentRateLimit,
  RATE_LIMIT_RULES,
} from "../../../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const configured = Boolean(env.ADMIN_ACCESS_KEY && env.ADMIN_ACCESS_KEY.length >= 32);
  return jsonResponse({
    authenticated: configured
      ? await isAdminSessionAuthorized(request, env.ADMIN_ACCESS_KEY)
      : false,
    configured,
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    if (!env.ADMIN_ACCESS_KEY || env.ADMIN_ACCESS_KEY.length < 32) {
      throw new AppHttpError(
        503,
        "Administrator access is not configured for this environment.",
      );
    }
    const limited = await enforcePersistentRateLimit(
      env.DB,
      request,
      RATE_LIMIT_RULES.adminLogin,
    );
    if (limited) return limited;

    const parsed = z
      .object({ key: z.string().min(32).max(512) })
      .strict()
      .safeParse(await parseJsonBody(request));
    if (!parsed.success) {
      throw new AppHttpError(400, "Enter a valid administrator access key.");
    }
    if (!(await verifyAdminAccessKey(parsed.data.key, env.ADMIN_ACCESS_KEY))) {
      throw new AppHttpError(401, "Administrator authentication failed.");
    }
    const token = await createAdminSessionToken(env.ADMIN_ACCESS_KEY);
    if (!token) {
      throw new AppHttpError(503, "Administrator sessions are unavailable.");
    }
    const headers = new Headers();
    appendAdminSessionCookie(request, headers, token);
    return jsonResponse({ authenticated: true }, 200, headers);
  } catch (error) {
    return handleRouteError(error);
  }
};

export const onRequestDelete: PagesFunction<Env> = async ({ request }) => {
  const originError = verifySameOrigin(request);
  if (originError) return originError;
  const headers = new Headers();
  appendClearAdminSessionCookie(request, headers);
  return jsonResponse({ authenticated: false }, 200, headers);
};
