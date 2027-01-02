import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertDriveBackupVersion,
  uploadCreatorSpaceBackupToDrive,
} from "../src/utils/googleDriveBackup.ts";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function mockDriveFetch(serialized: string, storedContent = serialized) {
  const fingerprintPromise = sha256Hex(serialized);
  return async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    if (url.includes("/drive/v3/files?q=")) {
      if (url.includes("mimeType")) {
        return Response.json({
          files: [{ id: "folder-1", name: "FriendCheck Backups" }],
        });
      }
      return Response.json({ files: [] });
    }
    if (url.startsWith("https://www.googleapis.com/upload/drive/v3/files?")) {
      return new Response(null, {
        status: 200,
        headers: { Location: "https://upload.example/session" },
      });
    }
    if (url === "https://upload.example/session" && init?.method === "PUT") {
      return Response.json({ id: "backup-file-1" });
    }
    if (url.includes("/drive/v3/files/backup-file-1?fields=")) {
      return Response.json({
        id: "backup-file-1",
        name: "FriendCheck-backup.fcb",
        modifiedTime: "2027-01-02T00:00:00.000Z",
        version: "1",
        appProperties: {
          friendcheckCiphertextFingerprint: await fingerprintPromise,
        },
      });
    }
    if (url.includes("/drive/v3/files/backup-file-1?alt=media")) {
      return new Response(storedContent, { status: 200 });
    }
    throw new Error(`Unexpected mocked Google Drive request: ${url}`);
  };
}

test("first Google Drive backup is allowed only when no file exists", () => {
  assert.doesNotThrow(() => assertDriveBackupVersion(null, null));
  assert.throws(
    () => assertDriveBackupVersion({ version: "7" }, null),
    /changed on another device/,
  );
});

test("Google Drive update requires the exact previously observed version", () => {
  assert.doesNotThrow(() => assertDriveBackupVersion({ version: "7" }, "7"));
  assert.throws(
    () => assertDriveBackupVersion({ version: "8" }, "7"),
    /changed on another device/,
  );
  assert.throws(
    () => assertDriveBackupVersion(null, "7"),
    /changed on another device/,
  );
});

test("unconditional Google Drive upload cannot replace an existing file", () => {
  assert.doesNotThrow(() => assertDriveBackupVersion(null));
  assert.throws(
    () => assertDriveBackupVersion({ version: "7" }),
    /Use Sync with Drive/,
  );
});

test("first Drive upload creates a file and verifies the actual stored ciphertext", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = {
    format: "friendcheck-creator-space-backup",
    version: 3,
    ciphertext: "opaque-ciphertext",
  };
  const serialized = JSON.stringify(encrypted);
  globalThis.fetch = mockDriveFetch(serialized) as typeof fetch;
  try {
    const result = await uploadCreatorSpaceBackupToDrive(
      "test-access-token",
      encrypted,
      { expectedVersion: null },
    );
    assert.equal(result.fileVersion, "1");
    assert.equal(result.fileName, "FriendCheck-backup.fcb");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Drive upload rejects metadata whose actual stored media differs", async () => {
  const originalFetch = globalThis.fetch;
  const encrypted = {
    format: "friendcheck-creator-space-backup",
    version: 3,
    ciphertext: "opaque-ciphertext",
  };
  const serialized = JSON.stringify(encrypted);
  globalThis.fetch = mockDriveFetch(
    serialized,
    serialized + "tampered",
  ) as typeof fetch;
  try {
    await assert.rejects(
      uploadCreatorSpaceBackupToDrive("test-access-token", encrypted, {
        expectedVersion: null,
      }),
      /stored content did not match/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
