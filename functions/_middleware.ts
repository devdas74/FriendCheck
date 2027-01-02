import type { Env } from "../src/worker/env.ts";
import { isAdminSessionAuthorized } from "../src/worker/adminAuth.ts";
import { getTemporarilyUnavailableApiFeature } from "../src/shared/featureAvailability.ts";
import {
  purgeExpiredDevicePairings,
  purgeExpiredOrRevokedSpaceSessions,
  refreshSpaceSession,
} from "../src/worker/creatorSpaceService.ts";
import {
  appendSpaceSessionCookie,
  applySecurityHeaders,
  handleRouteError,
  jsonResponse,
  readSpaceSessionCookie,
} from "../src/worker/http.ts";
import { purgeExpiredDeletedQuizzes } from "../src/worker/quizService.ts";
import { cleanupExpiredRateLimits } from "../src/worker/rateLimit.ts";

const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
let lastCleanupAt = 0;

async function runOpportunisticCleanup(db: D1Database): Promise<void> {
  try {
    const purged = await purgeExpiredDeletedQuizzes(db);
    if (purged > 0) {
      console.info(
        `Permanently deleted ${purged} expired FriendCheck quiz(es) in cleanup batch.`,
      );
    }
    await cleanupExpiredRateLimits(db);
    await purgeExpiredDevicePairings(db);
    await purgeExpiredOrRevokedSpaceSessions(db);
  } catch (error) {
    console.error("Opportunistic D1 cleanup failed; will retry later:", error);
  }
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const url = new URL(context.request.url);
  const unavailableFeature = getTemporarilyUnavailableApiFeature(url.pathname);
  if (unavailableFeature) {
    const adminSession = await isAdminSessionAuthorized(
      context.request,
      context.env.ADMIN_ACCESS_KEY,
    );
    const isAllowedAdminTestPath =
      (unavailableFeature.feature === "creatorSpace" &&
        (url.pathname === "/api/creator-space" ||
          url.pathname.startsWith("/api/creator-space/"))) ||
      (unavailableFeature.feature === "googleDrive" &&
        url.pathname === "/api/google/oauth-code") ||
      (unavailableFeature.feature === "supportReports" &&
        url.pathname.startsWith("/api/support/admin/"));

    if (!adminSession || !isAllowedAdminTestPath) {
      return jsonResponse(
        {
          error: unavailableFeature.reason,
          code: "FEATURE_TEMPORARILY_UNAVAILABLE",
          feature: unavailableFeature.feature,
        },
        503,
        { "Retry-After": "86400" },
      );
    }
  }
  const now = Date.now();

  if (
    url.pathname.startsWith("/api/") &&
    context.env.DB &&
    now - lastCleanupAt >= CLEANUP_INTERVAL_MS
  ) {
    lastCleanupAt = now;
    context.waitUntil(runOpportunisticCleanup(context.env.DB));
  }

  try {
    const response = await context.next();
    const headers = new Headers(response.headers);
    const setCookieHeaders = (
      headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie?.() ?? [headers.get("Set-Cookie") ?? ""];
    const responseSetsSpaceSession = setCookieHeaders.some((cookie) =>
      cookie.includes("fc_space_session="),
    );
    if (
      url.pathname.startsWith("/api/") &&
      context.env.DB &&
      !responseSetsSpaceSession
    ) {
      const sessionToken = readSpaceSessionCookie(context.request);
      if (sessionToken) {
        try {
          const refreshedExpiry = await refreshSpaceSession(
            context.env.DB,
            sessionToken,
          );
          if (refreshedExpiry) {
            appendSpaceSessionCookie(
              context.request,
              headers,
              sessionToken,
              refreshedExpiry,
            );
          }
        } catch (error) {
          // A failed best-effort refresh must not turn a successful API response
          // into a failure. The existing session still expires server-side.
          console.error("Creator Space session refresh failed:", error);
        }
      }
    }
    const contentType = headers.get("Content-Type") ?? "";
    const isApi = url.pathname.startsWith("/api/");
    const isHtml = contentType.includes("text/html");
    applySecurityHeaders(headers, { isHtml, noStore: isApi });
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (error) {
    return handleRouteError(error);
  }
};
