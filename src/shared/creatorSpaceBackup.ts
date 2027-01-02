/**
 * Client-side encryption envelope for optional Creator Space Google Drive backups.
 *
 * The independent backup recovery code never leaves the browser. The encrypted envelope
 * is safe to send to Drive and to the FriendCheck backup transport.
 */

export const CREATOR_SPACE_BACKUP_FORMAT =
  "friendcheck-creator-space-backup" as const;
export const CREATOR_SPACE_BACKUP_VERSION = 3 as const;
export const MAX_CREATOR_SPACE_BACKUP_PLAINTEXT_BYTES = 64 * 1024 * 1024;
export const MAX_CREATOR_SPACE_BACKUP_COMPRESSED_BYTES = 16 * 1024 * 1024;

const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const BACKUP_KEY_CONTEXT = "FriendCheck independent backup recovery v3";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export interface EncryptedCreatorSpaceBackup {
  format: typeof CREATOR_SPACE_BACKUP_FORMAT;
  version: typeof CREATOR_SPACE_BACKUP_VERSION;
  kdf: "HKDF-SHA-256";
  cipher: "AES-256-GCM";
  compression: "gzip";
  salt: string;
  iv: string;
  createdAt: string;
  ciphertext: string;
}

/** Generate a 150-bit, user-held backup recovery code. */
export function generateBackupRecoveryCode(): string {
  // Reject the five values above the largest multiple of the 31-character
  // alphabet so every recovery-code character has equal probability.
  const characters: string[] = [];
  while (characters.length < 30) {
    const random = crypto.getRandomValues(new Uint8Array(40));
    for (const value of random) {
      if (value < 248) {
        characters.push(RECOVERY_ALPHABET[value % 31]);
        if (characters.length === 30) break;
      }
    }
  }
  const groups = Array.from({ length: 6 }, (_, index) =>
    characters.slice(index * 5, index * 5 + 5).join(""),
  );
  return `FCB-${groups.join("-")}`;
}

function normalizeBackupRecoveryCode(input: string): string {
  if (typeof input !== "string") {
    throw new Error("Enter your backup recovery code.");
  }
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (
    cleaned.length !== 33 ||
    !cleaned.startsWith("FCB") ||
    Array.from(cleaned.slice(3)).some(
      (character) => !RECOVERY_ALPHABET.includes(character),
    )
  ) {
    throw new Error("Enter a valid backup recovery code.");
  }
  return cleaned;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
    );
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/g, "");
}

function decodeBase64Url(value: string, maximumBytes: number): Uint8Array {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > Math.ceil((maximumBytes * 4) / 3) + 4 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) {
    throw new Error("The backup file is invalid or too large.");
  }
  const standard = value.replaceAll("-", "+").replaceAll("_", "/");
  const padded = standard + "=".repeat((4 - (standard.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error("The backup file is invalid.");
  }
  if (binary.length > maximumBytes) {
    throw new Error("The backup file is too large.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function createAuthenticatedHeader(
  envelope: Pick<
    EncryptedCreatorSpaceBackup,
    | "format"
    | "version"
    | "kdf"
    | "cipher"
    | "compression"
    | "salt"
    | "iv"
    | "createdAt"
  >,
): ArrayBuffer {
  // Property order is intentionally fixed; this exact header is AES-GCM AAD.
  const encoded = encoder.encode(
    JSON.stringify({
      format: envelope.format,
      version: envelope.version,
      kdf: envelope.kdf,
      cipher: envelope.cipher,
      compression: envelope.compression,
      salt: envelope.salt,
      iv: envelope.iv,
      createdAt: envelope.createdAt,
    }),
  );
  return encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  ) as ArrayBuffer;
}

async function deriveBackupKey(
  backupRecoveryCode: string,
  salt: Uint8Array,
): Promise<CryptoKey> {
  const normalized = normalizeBackupRecoveryCode(backupRecoveryCode);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(normalized),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(salt).buffer,
      info: encoder.encode(BACKUP_KEY_CONTEXT),
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function gzipTransform(
  input: Uint8Array,
  direction: "compress" | "decompress",
  maximumOutputBytes: number,
): Promise<Uint8Array> {
  const transform =
    direction === "compress"
      ? new CompressionStream("gzip")
      : new DecompressionStream("gzip");
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const reader = new Blob([copy.buffer])
    .stream()
    .pipeThrough(transform)
    .getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximumOutputBytes) {
      await reader.cancel();
      throw new Error("The backup exceeds the supported size limit.");
    }
    chunks.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function encryptCreatorSpaceBackup(
  snapshot: unknown,
  backupRecoveryCode: string,
  createdAt = new Date().toISOString(),
): Promise<EncryptedCreatorSpaceBackup> {
  if (!isRecord(snapshot)) {
    throw new Error("The Creator Space backup snapshot is invalid.");
  }
  if (!Number.isFinite(Date.parse(createdAt))) {
    throw new Error("The backup timestamp is invalid.");
  }

  const plaintext = encoder.encode(JSON.stringify(snapshot));
  if (plaintext.byteLength === 0) {
    throw new Error("The Creator Space backup is empty.");
  }
  if (plaintext.byteLength > MAX_CREATOR_SPACE_BACKUP_PLAINTEXT_BYTES) {
    throw new Error("The Creator Space backup is too large to encrypt.");
  }

  const compressed = await gzipTransform(
    plaintext,
    "compress",
    MAX_CREATOR_SPACE_BACKUP_COMPRESSED_BYTES,
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const envelopeHeader = {
    format: CREATOR_SPACE_BACKUP_FORMAT,
    version: CREATOR_SPACE_BACKUP_VERSION,
    kdf: "HKDF-SHA-256" as const,
    cipher: "AES-256-GCM" as const,
    compression: "gzip" as const,
    salt: encodeBase64Url(salt),
    iv: encodeBase64Url(iv),
    createdAt: new Date(createdAt).toISOString(),
  };
  const key = await deriveBackupKey(backupRecoveryCode, salt);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(iv).buffer,
      additionalData: createAuthenticatedHeader(envelopeHeader),
      tagLength: 128,
    },
    key,
    new Uint8Array(compressed).buffer,
  );

  return {
    ...envelopeHeader,
    ciphertext: encodeBase64Url(new Uint8Array(ciphertext)),
  };
}

export async function decryptCreatorSpaceBackup(
  input: unknown,
  backupRecoveryCode: string,
): Promise<Record<string, unknown>> {
  if (!isRecord(input)) {
    throw new Error("The backup file is invalid.");
  }
  const allowedKeys = [
    "format",
    "version",
    "kdf",
    "cipher",
    "compression",
    "salt",
    "iv",
    "createdAt",
    "ciphertext",
  ];
  if (
    Object.keys(input).length !== allowedKeys.length ||
    allowedKeys.some((key) => !Object.hasOwn(input, key)) ||
    input.format !== CREATOR_SPACE_BACKUP_FORMAT ||
    input.version !== CREATOR_SPACE_BACKUP_VERSION ||
    input.kdf !== "HKDF-SHA-256" ||
    input.cipher !== "AES-256-GCM" ||
    input.compression !== "gzip" ||
    typeof input.salt !== "string" ||
    typeof input.iv !== "string" ||
    typeof input.createdAt !== "string" ||
    !Number.isFinite(Date.parse(input.createdAt)) ||
    typeof input.ciphertext !== "string"
  ) {
    throw new Error("The backup format is not supported or is invalid.");
  }

  const envelope = input as unknown as EncryptedCreatorSpaceBackup;
  const salt = decodeBase64Url(envelope.salt, 16);
  const iv = decodeBase64Url(envelope.iv, 12);
  const ciphertext = decodeBase64Url(
    envelope.ciphertext,
    MAX_CREATOR_SPACE_BACKUP_COMPRESSED_BYTES + 16,
  );
  if (
    salt.byteLength !== 16 ||
    iv.byteLength !== 12 ||
    ciphertext.byteLength < 16
  ) {
    throw new Error("The backup file is invalid.");
  }

  try {
    const key = await deriveBackupKey(backupRecoveryCode, salt);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv as BufferSource,
        additionalData: createAuthenticatedHeader(envelope),
        tagLength: 128,
      },
      key,
      new Uint8Array(ciphertext).buffer,
    );
    const decompressed = await gzipTransform(
      new Uint8Array(plaintext),
      "decompress",
      MAX_CREATOR_SPACE_BACKUP_PLAINTEXT_BYTES,
    );
    const parsed: unknown = JSON.parse(decoder.decode(decompressed));
    if (!isRecord(parsed)) {
      throw new Error("The backup contents are invalid.");
    }
    return parsed;
  } catch {
    // Do not distinguish a wrong key from authenticated-ciphertext tampering.
    throw new Error(
      "Could not decrypt this backup. Check the backup recovery code and file integrity.",
    );
  }
}
