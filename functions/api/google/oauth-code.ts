import type { Env } from "../../../src/worker/env.ts";
import { jsonResponse } from "../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../src/worker/rateLimit.ts";

const MAX_CODE_BODY_BYTES = 8 * 1024;
interface GoogleTokenExchangeResponse {
  access_token?: string;
  expires_in?: number;
}

function getAllowedRequestOrigin(request: Request, env: Env): string | null {
  const url = new URL(request.url);
  const requestOrigin = url.origin;
  if (env.ENVIRONMENT === "production" || env.ENVIRONMENT === "preview") {
    if (!env.SITE_ORIGIN) return null;
    try {
      return new URL(env.SITE_ORIGIN).origin === requestOrigin
        ? requestOrigin
        : null;
    } catch {
      return null;
    }
  }
  if (
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    return requestOrigin;
  if (!env.SITE_ORIGIN) return requestOrigin;
  try {
    return new URL(env.SITE_ORIGIN).origin === requestOrigin
      ? requestOrigin
      : null;
  } catch {
    return null;
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const allowedOrigin = getAllowedRequestOrigin(request, env);
  if (
    !allowedOrigin ||
    request.headers.get("Origin") !== allowedOrigin ||
    request.headers.get("X-Requested-With") !== "XmlHttpRequest"
  ) {
    return jsonResponse(
      { error: "Google authorization request was rejected." },
      403,
    );
  }
  if (
    !request.headers
      .get("Content-Type")
      ?.toLowerCase()
      .startsWith("application/x-www-form-urlencoded")
  ) {
    return jsonResponse(
      { error: "Invalid Google authorization request." },
      415,
    );
  }
  const length = Number(request.headers.get("Content-Length") ?? 0);
  if (length > MAX_CODE_BODY_BYTES)
    return jsonResponse(
      { error: "Google authorization request is too large." },
      413,
    );
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return jsonResponse(
      {
        error:
          "Google Drive authorization is not configured on this environment yet.",
      },
      503,
    );
  }
  const limited = await enforcePersistentRateLimit(
    env.DB,
    request,
    RATE_LIMIT_RULES.googleOAuthCode,
  );
  if (limited) return limited;
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_CODE_BODY_BYTES) {
    return jsonResponse(
      { error: "Google authorization request is too large." },
      413,
    );
  }
  const code = new URLSearchParams(rawBody).get("code")?.trim();
  if (!code || code.length > 4096)
    return jsonResponse(
      { error: "Google did not provide a valid authorization code." },
      400,
    );

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: allowedOrigin,
    grant_type: "authorization_code",
  });
  try {
    const googleResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    });
    const result = (await googleResponse
      .json()
      .catch(() => ({}))) as GoogleTokenExchangeResponse;
    if (
      !googleResponse.ok ||
      typeof result.access_token !== "string" ||
      !result.access_token ||
      !Number.isFinite(result.expires_in) ||
      Number(result.expires_in) <= 0
    ) {
      return jsonResponse(
        { error: "Google authorization could not be completed. Please retry." },
        502,
      );
    }
    // Deliberately discard any refresh_token: Drive access is explicit and interactive only.
    return jsonResponse(
      {
        access_token: result.access_token,
        expires_in: Number(result.expires_in),
        token_type: "Bearer",
      },
      200,
    );
  } catch {
    return jsonResponse(
      {
        error:
          "Google authorization service is temporarily unavailable. Please retry.",
      },
      502,
    );
  }
};
