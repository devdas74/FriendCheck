import {
  CREATOR_COOKIE_NAME,
  CREATOR_COOKIE_PATH,
  PARTICIPANT_COOKIE_MAX_AGE_SECONDS,
  PARTICIPANT_COOKIE_NAME,
  SPACE_SESSION_COOKIE_NAME,
  generateOpaqueToken,
  hashToken,
  isSecureRequest,
  parseCookies,
  serializeCookie,
} from "./crypto.ts";

export const MAX_JSON_BODY_BYTES = 32 * 1024;

export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
};

export const HTML_CSP_HEADER =
  "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://accounts.google.com https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://challenges.cloudflare.com https://www.googleapis.com https://oauth2.googleapis.com https://accounts.google.com/gsi/; frame-src https://challenges.cloudflare.com https://accounts.google.com https://accounts.google.com/gsi/; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'self'";

export class AppHttpError extends Error {
  status: number;
  headers?: Record<string, string>;
  bodyExtra?: Record<string, unknown>;

  constructor(
    status: number,
    message: string,
    headers?: Record<string, string>,
    bodyExtra?: Record<string, unknown>,
  ) {
    super(message);
    this.status = status;
    this.headers = headers;
    this.bodyExtra = bodyExtra;
  }
}

export function applySecurityHeaders(
  headers: Headers,
  options: { isHtml?: boolean; noStore?: boolean } = {},
): void {
  for (const [key, value] of Object.entries(BASE_SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (options.isHtml && !headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", HTML_CSP_HEADER);
  }
  if (options.noStore) {
    headers.set("Cache-Control", "no-store");
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Headers | Record<string, string> = {},
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  applySecurityHeaders(headers, { noStore: true });
  return new Response(JSON.stringify(body), { status, headers });
}

export function handleRouteError(error: unknown): Response {
  if (error instanceof AppHttpError) {
    return jsonResponse(
      { error: error.message, ...(error.bodyExtra ?? {}) },
      error.status,
      error.headers ?? {},
    );
  }
  // Never leak stack traces, SQL errors, or internal tokens to clients.
  console.error("Unhandled API error:", error);
  return jsonResponse(
    {
      error: "An unexpected server error occurred. Please try again later.",
    },
    500,
  );
}

/**
 * Trust Cloudflare's edge-provided CF-Connecting-IP header only.
 * Never read leftmost client-spoofable X-Forwarded-For values.
 */
export function getTrustedClientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (cfIp) {
    const normalized = cfIp.startsWith("::ffff:") ? cfIp.slice(7) : cfIp;
    return normalized.slice(0, 64) || "unknown";
  }
  return "local-dev";
}

/**
 * Enforce same-origin browser requests on cookie-authenticated or state-changing
 * endpoints. Requires Origin (or same-origin Referer fallback).
 */
export function verifySameOrigin(request: Request): Response | null {
  const candidate =
    request.headers.get("Origin") || request.headers.get("Referer");

  if (!candidate) {
    return jsonResponse(
      { error: "A same-origin browser request is required." },
      403,
    );
  }

  try {
    const candidateUrl = new URL(candidate);
    const requestUrl = new URL(request.url);
    const forwardedHost = request.headers.get("Host");
    const expectedOrigin = forwardedHost
      ? new URL(
          `${isSecureRequest(request) ? "https" : "http"}://${forwardedHost}`,
        ).origin
      : requestUrl.origin;

    if (
      (candidateUrl.protocol === "http:" ||
        candidateUrl.protocol === "https:") &&
      !candidateUrl.username &&
      !candidateUrl.password &&
      candidateUrl.origin === expectedOrigin
    ) {
      return null;
    }
  } catch {
    // Reject malformed Origin or Referer headers.
  }

  return jsonResponse({ error: "Cross-origin request rejected." }, 403);
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength) {
    const numeric = Number.parseInt(contentLength, 10);
    if (Number.isFinite(numeric) && numeric > MAX_JSON_BODY_BYTES) {
      throw new AppHttpError(413, "Request payload is too large.");
    }
  }

  const rawBuffer = await request.arrayBuffer();
  if (rawBuffer.byteLength > MAX_JSON_BODY_BYTES) {
    throw new AppHttpError(413, "Request payload is too large.");
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(rawBuffer);
  if (!text.trim()) {
    throw new AppHttpError(400, "Invalid JSON request body.");
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new AppHttpError(400, "Invalid JSON request body.");
  }
}

export function readCreatorCookie(request: Request): string | undefined {
  const val = parseCookies(request).get(CREATOR_COOKIE_NAME);
  return typeof val === "string" && val.length >= 16 ? val : undefined;
}

export async function readParticipantCookieHash(
  request: Request,
): Promise<string | null> {
  const val = parseCookies(request).get(PARTICIPANT_COOKIE_NAME);
  if (!val || val.length < 16) return null;
  return hashToken(val);
}

export function ensureParticipantCookie(
  request: Request,
  headers: Headers,
): string {
  const existing = parseCookies(request).get(PARTICIPANT_COOKIE_NAME);
  if (typeof existing === "string" && existing.length >= 16) {
    return existing;
  }
  const fresh = generateOpaqueToken();
  headers.append(
    "Set-Cookie",
    serializeCookie(PARTICIPANT_COOKIE_NAME, fresh, {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Lax",
      path: "/api",
      maxAge: PARTICIPANT_COOKIE_MAX_AGE_SECONDS,
    }),
  );
  return fresh;
}

export function appendCreatorCookie(
  request: Request,
  headers: Headers,
  token: string,
  expires: Date,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(CREATOR_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Lax",
      path: CREATOR_COOKIE_PATH,
      expires,
    }),
  );
}

export function appendClearCreatorCookie(
  request: Request,
  headers: Headers,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(CREATOR_COOKIE_NAME, "", {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Lax",
      path: CREATOR_COOKIE_PATH,
      maxAge: 0,
      expires: new Date(0),
    }),
  );
}

export function readSpaceSessionCookie(request: Request): string | undefined {
  const val = parseCookies(request).get(SPACE_SESSION_COOKIE_NAME);
  return typeof val === "string" && val.length >= 24 ? val : undefined;
}

export function appendSpaceSessionCookie(
  request: Request,
  headers: Headers,
  token: string,
  expires: Date,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(SPACE_SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Lax",
      path: CREATOR_COOKIE_PATH,
      expires,
    }),
  );
}

export function appendClearSpaceSessionCookie(
  request: Request,
  headers: Headers,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(SPACE_SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Lax",
      path: CREATOR_COOKIE_PATH,
      maxAge: 0,
      expires: new Date(0),
    }),
  );
}

export function parsePageQueryParam(url: URL): number {
  const rawPage = url.searchParams.get("page");
  if (rawPage === null) return 1;
  if (!/^[0-9]+$/.test(rawPage)) {
    throw new AppHttpError(400, "Invalid participant page.");
  }
  const parsed = Number(rawPage);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100000) {
    throw new AppHttpError(400, "Invalid participant page.");
  }
  return parsed;
}
