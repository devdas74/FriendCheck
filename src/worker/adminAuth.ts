import {
  isSecureRequest,
  parseCookies,
  serializeCookie,
} from "./crypto.ts";

export const ADMIN_SESSION_COOKIE_NAME = "fc_admin_session";
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const MIN_ADMIN_KEY_LENGTH = 32;
const encoder = new TextEncoder();

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

async function importSigningKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function verifyAdminAccessKey(
  supplied: string,
  expected: string | undefined,
): Promise<boolean> {
  if (
    !expected ||
    expected.length < MIN_ADMIN_KEY_LENGTH ||
    supplied.length < MIN_ADMIN_KEY_LENGTH ||
    supplied.length > 512
  ) {
    return false;
  }
  const [suppliedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(suppliedHash);
  const right = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index]! ^ right[index]!;
  }
  return difference === 0;
}

export async function createAdminSessionToken(
  secret: string | undefined,
  now = Date.now(),
): Promise<string | null> {
  if (!secret || secret.length < MIN_ADMIN_KEY_LENGTH) return null;
  const payload = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        version: 1,
        issuedAt: now,
        expiresAt: now + ADMIN_SESSION_TTL_MS,
      }),
    ),
  );
  const key = await importSigningKey(secret);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(payload) as BufferSource,
  );
  return `${payload}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function isAdminSessionAuthorized(
  request: Request,
  secret: string | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!secret || secret.length < MIN_ADMIN_KEY_LENGTH) return false;
  const token = parseCookies(request).get(ADMIN_SESSION_COOKIE_NAME);
  if (!token || token.length > 1024) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const payloadBytes = decodeBase64Url(parts[0]!);
  const signature = decodeBase64Url(parts[1]!);
  if (!payloadBytes || !signature || signature.length !== 32) return false;

  try {
    const payload = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(payloadBytes),
    ) as {
      version?: unknown;
      issuedAt?: unknown;
      expiresAt?: unknown;
    };
    if (
      payload.version !== 1 ||
      typeof payload.issuedAt !== "number" ||
      typeof payload.expiresAt !== "number" ||
      !Number.isSafeInteger(payload.issuedAt) ||
      !Number.isSafeInteger(payload.expiresAt) ||
      payload.issuedAt > now + 60_000 ||
      payload.expiresAt <= now ||
      payload.expiresAt - payload.issuedAt !== ADMIN_SESSION_TTL_MS
    ) {
      return false;
    }
    const key = await importSigningKey(secret);
    return await crypto.subtle.verify(
      "HMAC",
      key,
      signature as BufferSource,
      encoder.encode(parts[0]!) as BufferSource,
    );
  } catch {
    return false;
  }
}

export function appendAdminSessionCookie(
  request: Request,
  headers: Headers,
  token: string,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(ADMIN_SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Strict",
      path: "/api",
      maxAge: ADMIN_SESSION_TTL_MS / 1000,
    }),
  );
}

export function appendClearAdminSessionCookie(
  request: Request,
  headers: Headers,
): void {
  headers.append(
    "Set-Cookie",
    serializeCookie(ADMIN_SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: isSecureRequest(request),
      sameSite: "Strict",
      path: "/api",
      maxAge: 0,
      expires: new Date(0),
    }),
  );
}
