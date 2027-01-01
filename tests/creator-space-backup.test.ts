import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decryptCreatorSpaceBackup,
  encryptCreatorSpaceBackup,
} from "../src/shared/creatorSpaceBackup.ts";

const recoveryKey = "FCS-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH-IIII";

test("Creator Space backup encrypts and decrypts a snapshot", async () => {
  const snapshot = {
    schemaVersion: 1,
    space: { defaultCreatorName: "KD" },
    quizzes: [{ id: "quiz-1", title: "private quiz title" }],
  };
  const encrypted = await encryptCreatorSpaceBackup(
    snapshot,
    recoveryKey,
    "2027-01-01T12:00:00.000Z",
  );

  assert.equal(encrypted.format, "friendcheck-creator-space-backup");
  assert.equal(encrypted.version, 1);
  assert.equal(JSON.stringify(encrypted).includes("private quiz title"), false);
  assert.equal(JSON.stringify(encrypted).includes(recoveryKey), false);
  assert.deepEqual(
    await decryptCreatorSpaceBackup(encrypted, recoveryKey),
    snapshot,
  );
});

test("Creator Space backup rejects a wrong recovery key", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    recoveryKey,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup(
      encrypted,
      "FCS-BBBB-AAAA-CCCC-DDDD-EEEE-FFFF-GGGG-HHHH-IIII",
    ),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup rejects authenticated ciphertext tampering", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    recoveryKey,
  );
  const changed = {
    ...encrypted,
    ciphertext:
      (encrypted.ciphertext[0] === "A" ? "B" : "A") +
      encrypted.ciphertext.slice(1),
  };
  await assert.rejects(
    decryptCreatorSpaceBackup(changed, recoveryKey),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup authenticates envelope metadata", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    recoveryKey,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup(
      { ...encrypted, createdAt: "2027-01-02T12:00:00.000Z" },
      recoveryKey,
    ),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup rejects unsupported and malformed envelopes", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    recoveryKey,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup({ ...encrypted, version: 2 }, recoveryKey),
    /format is not supported/,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup({ ...encrypted, iv: "not-base64!" }, recoveryKey),
    /format is not supported|backup file is invalid/,
  );
});
