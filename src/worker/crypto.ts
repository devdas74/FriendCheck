const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const GUEST_ANIMALS = [
  "Owl",
  "Fox",
  "Robin",
  "Panda",
  "Koala",
  "Otter",
  "Finch",
  "Badger",
  "Falcon",
  "Tiger",
];

// Cloudflare Workers Web Crypto enforces a maximum PBKDF2 iteration count of 100,000.
// This native C++ KDF runs within the Workers Free 10 ms CPU budget while protecting
// 59-bit recovery codes (12 chars from 31-char alphabet) alongside persistent
// 5-failure/15-min lockout, persistent IP+slug rate limiting, and Turnstile.
export const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BITS = 256;
const PBKDF2_SALT_BYTES = 16;

export const CREATOR_COOKIE_NAME = "fc_creator";
export const SPACE_SESSION_COOKIE_NAME = "fc_space_session";
export const PARTICIPANT_COOKIE_NAME = "fc_participant";
export const CREATOR_COOKIE_PATH = "/api";
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SPACE_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const PAIRING_TTL_MS = 2 * 60 * 1000;
export const PARTICIPANT_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export function generateUuid(): string {
  return crypto.randomUUID();
}

export function generateSlug(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function generateRecoveryCode(): string {
  // True rejection sampling avoids both out-of-bounds indexing and modulo bias
  // across the 31-character readable alphabet (omitting I, L, O, 0, 1).
  const alphabetLen = RECOVERY_ALPHABET.length;
  const maxAccepted = Math.floor(256 / alphabetLen) * alphabetLen;
  const buf = new Uint8Array(16);
  let chars = "";
  while (chars.length < 12) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < 12; i += 1) {
      const value = buf[i]!;
      if (value < maxAccepted) {
        chars += RECOVERY_ALPHABET[value % alphabetLen]!;
      }
    }
  }
  return `FC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function derivePbkdf2Bits(
  normalizedInput: string,
  salt: Uint8Array,
  iterations: number,
  keyLengthBytes: number,
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalizedInput),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as BufferSource,
      iterations,
    },
    keyMaterial,
    keyLengthBytes * 8,
  );
  return new Uint8Array(derived);
}

export async function hashRecoveryCode(code: string): Promise<string> {
  const normalized = normalizeRecoveryCode(code);
  const salt = new Uint8Array(PBKDF2_SALT_BYTES);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2Bits(
    normalized,
    salt,
    PBKDF2_ITERATIONS,
    PBKDF2_KEY_BITS / 8,
  );
  return `pbkdf2-sha256:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(derived)}`;
}

export async function verifyRecoveryCode(
  input: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split(":");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") {
    // Legacy scrypt hashes from the retired Node/PostgreSQL backend cannot run
    // inside Workers Free CPU limits and fail closed cleanly.
    return false;
  }
  const iterations = Number.parseInt(parts[1] ?? "", 10);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < 10_000 ||
    iterations > 100_000
  ) {
    return false;
  }
  const salt = hexToBytes(parts[2] ?? "");
  const expected = hexToBytes(parts[3] ?? "");
  if (!salt || !expected || salt.length < 16 || expected.length < 32) {
    return false;
  }
  const normalized = normalizeRecoveryCode(input);
  const derived = await derivePbkdf2Bits(
    normalized,
    salt,
    iterations,
    expected.length,
  );
  return timingSafeEqualBytes(derived, expected);
}

export function generateOpaqueToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return bytesToHex(new Uint8Array(digest));
}

export function generateGuestName(): string {
  const random = new Uint32Array(2);
  crypto.getRandomValues(random);
  const animal = GUEST_ANIMALS[random[0]! % GUEST_ANIMALS.length]!;
  const num = 10 + (random[1]! % 89);
  return `Guest ${animal} ${num}`;
}

export function parseCookies(request: Request): Map<string, string> {
  const map = new Map<string, string>();
  const header = request.headers.get("Cookie");
  if (!header) return map;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      map.set(name, decodeURIComponent(rawValue));
    } catch {
      map.set(name, rawValue);
    }
  }
  return map;
}

export function isSecureRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("X-Forwarded-Proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  const cfVisitor = request.headers.get("CF-Visitor");
  if (cfVisitor && cfVisitor.includes('"scheme":"https"')) {
    return true;
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return true;
  }
}

export function serializeCookie(
  name: string,
  value: string,
  options: {
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "Lax" | "Strict" | "None";
    maxAge?: number;
    expires?: Date;
  } = {},
): string {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  segments.push(`Path=${options.path ?? "/"}`);
  if (options.httpOnly) segments.push("HttpOnly");
  if (options.secure) segments.push("Secure");
  segments.push(`SameSite=${options.sameSite ?? "Lax"}`);
  if (options.maxAge !== undefined) {
    segments.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  if (options.expires) {
    segments.push(`Expires=${options.expires.toUTCString()}`);
  }
  return segments.join("; ");
}

function generateReadableChars(length: number): string {
  const alphabetLen = RECOVERY_ALPHABET.length;
  const maxAccepted = Math.floor(256 / alphabetLen) * alphabetLen;
  const buf = new Uint8Array(Math.max(16, length));
  let chars = "";
  while (chars.length < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < length; i += 1) {
      const value = buf[i]!;
      if (value < maxAccepted) {
        chars += RECOVERY_ALPHABET[value % alphabetLen]!;
      }
    }
  }
  return chars;
}

/**
 * Generates a high-entropy Creator Space recovery key distinct from legacy per-quiz FC-* codes.
 * Format: FCS-<id:8>-<secret:28> grouped into 4-char blocks for readability.
 * - id: 8 chars (~40 bits) used solely for O(1) indexed lookup via SHA-256 hash.
 * - secret: 28 chars (~138.7 bits) verified via salted PBKDF2-HMAC-SHA256 (100,000 iterations).
 */
export function generateSpaceRecoveryKey(): {
  recoveryKey: string;
  keyId: string;
  secret: string;
} {
  const keyId = generateReadableChars(8);
  const secret = generateReadableChars(28);
  const groups = [
    keyId.slice(0, 4),
    keyId.slice(4, 8),
    secret.slice(0, 4),
    secret.slice(4, 8),
    secret.slice(8, 12),
    secret.slice(12, 16),
    secret.slice(16, 20),
    secret.slice(20, 24),
    secret.slice(24, 28),
  ];
  return {
    recoveryKey: `FCS-${groups.join("-")}`,
    keyId,
    secret,
  };
}

export function parseSpaceRecoveryKey(raw: string): {
  keyId: string;
  secret: string;
} | null {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!cleaned.startsWith("FCS") || cleaned.length !== 39) {
    return null;
  }
  const keyId = cleaned.slice(3, 11);
  const secret = cleaned.slice(11, 39);
  for (const ch of keyId + secret) {
    if (!RECOVERY_ALPHABET.includes(ch)) return null;
  }
  return { keyId, secret };
}

export async function hashSpaceRecoveryKeyId(keyId: string): Promise<string> {
  return hashToken(`fcs-id:${keyId.toUpperCase()}`);
}

export async function hashSpaceRecoverySecret(secret: string): Promise<string> {
  return hashRecoveryCode(secret);
}

export async function verifySpaceRecoverySecret(
  secret: string,
  storedHash: string,
): Promise<boolean> {
  return verifyRecoveryCode(secret, storedHash);
}

export function generatePairingConfirmationCode(): string {
  const raw = generateReadableChars(6);
  return `${raw.slice(0, 3)}-${raw.slice(3, 6)}`;
}

export function normalizePairingConfirmationCode(raw: string): string {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length !== 6) return "";
  for (const ch of cleaned) {
    if (!RECOVERY_ALPHABET.includes(ch)) return "";
  }
  return `${cleaned.slice(0, 3)}-${cleaned.slice(3, 6)}`;
}

export function generatePairingSecret(): string {
  return generateOpaqueToken();
}

export async function hashPairingSecret(secret: string): Promise<string> {
  return hashToken(`fc-pair:${secret}`);
}

/**
 * Produces a broad, privacy-conscious browser/platform label from User-Agent
 * without fingerprinting hardware, versions, IP, or canvas attributes.
 */
export function summarizeUserAgent(userAgent: string | null): string {
  if (!userAgent) return "Unknown browser";
  const ua = userAgent.toLowerCase();

  let os = "Device";
  if (ua.includes("iphone")) os = "iPhone";
  else if (ua.includes("ipad")) os = "iPad";
  else if (ua.includes("android")) os = "Android";
  else if (ua.includes("windows")) os = "Windows";
  else if (ua.includes("mac os") || ua.includes("macintosh")) os = "Mac";
  else if (ua.includes("cros")) os = "Chromebook";
  else if (ua.includes("linux")) os = "Linux";

  let browser = "Browser";
  if (ua.includes("edg/")) browser = "Edge";
  else if (ua.includes("firefox/") || ua.includes("fxios/"))
    browser = "Firefox";
  else if (ua.includes("chrome/") || ua.includes("crios/")) browser = "Chrome";
  else if (ua.includes("safari/")) browser = "Safari";

  return `${browser} on ${os}`;
}
