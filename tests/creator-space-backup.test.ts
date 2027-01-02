import assert from "node:assert/strict";
import { test } from "node:test";
import { validateCreatorSpaceBackupSnapshot } from "../src/shared/creatorSpaceBackupSnapshot.ts";
import {
  decryptCreatorSpaceBackup,
  encryptCreatorSpaceBackup,
  generateBackupRecoveryCode,
} from "../src/shared/creatorSpaceBackup.ts";

const backupRecoveryCode = "FCB-AAAAA-BBBBB-CCCCC-DDDDD-EEEEE-FFFFF";

test("Creator Space backup encrypts and decrypts a snapshot", async () => {
  const snapshot = {
    schemaVersion: 1,
    space: { defaultCreatorName: "KD" },
    quizzes: [{ id: "quiz-1", title: "private quiz title" }],
  };
  const encrypted = await encryptCreatorSpaceBackup(
    snapshot,
    backupRecoveryCode,
    "2027-01-01T12:00:00.000Z",
  );

  assert.equal(encrypted.format, "friendcheck-creator-space-backup");
  assert.equal(encrypted.version, 3);
  assert.equal(encrypted.compression, "gzip");
  assert.equal(JSON.stringify(encrypted).includes("private quiz title"), false);
  assert.equal(JSON.stringify(encrypted).includes(backupRecoveryCode), false);
  assert.deepEqual(
    await decryptCreatorSpaceBackup(encrypted, backupRecoveryCode),
    snapshot,
  );
});

test("Creator Space backup compresses repetitive snapshots before encryption", async () => {
  const snapshot = {
    schemaVersion: 1,
    records: Array.from({ length: 14000 }, (_, index) => ({
      id: `attempt-${index}`,
      answers: [0, 1, 2, 3, 1, 0, 2, 3, 1, 0],
      playerName: "Participant",
    })),
  };
  const plaintextBytes = new TextEncoder().encode(
    JSON.stringify(snapshot),
  ).byteLength;
  const encrypted = await encryptCreatorSpaceBackup(
    snapshot,
    backupRecoveryCode,
  );
  assert.ok(plaintextBytes > 1024 * 1024);
  assert.ok(encrypted.ciphertext.length < 100_000);
  assert.deepEqual(
    await decryptCreatorSpaceBackup(encrypted, backupRecoveryCode),
    snapshot,
  );
});

test("Creator Space backup rejects a wrong recovery key", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    backupRecoveryCode,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup(
      encrypted,
      "FCB-BBBBB-AAAAA-CCCCC-DDDDD-EEEEE-FFFFF",
    ),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup rejects authenticated ciphertext tampering", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    backupRecoveryCode,
  );
  const changed = {
    ...encrypted,
    ciphertext:
      (encrypted.ciphertext[0] === "A" ? "B" : "A") +
      encrypted.ciphertext.slice(1),
  };
  await assert.rejects(
    decryptCreatorSpaceBackup(changed, backupRecoveryCode),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup authenticates envelope metadata", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    backupRecoveryCode,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup(
      { ...encrypted, createdAt: "2027-01-02T12:00:00.000Z" },
      backupRecoveryCode,
    ),
    /Could not decrypt this backup/,
  );
});

test("Creator Space backup rejects unsupported and malformed envelopes", async () => {
  const encrypted = await encryptCreatorSpaceBackup(
    { schemaVersion: 1, quizzes: [] },
    backupRecoveryCode,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup({ ...encrypted, version: 4 }, backupRecoveryCode),
    /format is not supported/,
  );
  await assert.rejects(
    decryptCreatorSpaceBackup(
      { ...encrypted, iv: "not-base64!" },
      backupRecoveryCode,
    ),
    /format is not supported|backup file is invalid/,
  );
});

test("backup recovery code generation produces a valid independent code", () => {
  const code = generateBackupRecoveryCode();
  assert.match(code, /^FCB-[A-HJ-NP-Z2-9]{5}(?:-[A-HJ-NP-Z2-9]{5}){5}$/);
  assert.equal(code.replace(/-/g, "").length, 33);
  assert.notEqual(code, backupRecoveryCode);
});

test("legacy snapshot v1 upgrades to schema v2 without losing opted-in history", () => {
  const snapshot = {
    schemaVersion: 1,
    createdAt: "2027-01-01T12:00:00.000Z",
    sourceSpaceId: "space-1",
    preferences: {
      defaultCreatorName: null,
      locale: "en",
      defaultIsPublic: false,
      syncPersonalHistory: true,
    },
    localData: { quizzes: [], attempts: [], playerName: "" },
    creatorSpaceData: {
      quizzes: [],
      personalAttempts: [{
        id: "history-1",
        quizId: "quiz-1",
        quizTitle: "Quiz",
        playerName: "Player",
        score: 1,
        totalQuestions: 1,
        percentage: 100,
        durationSeconds: 10,
        answers: [1],
        completedAt: "2027-01-01T12:00:00.000Z",
      }],
    },
  };
  const upgraded = validateCreatorSpaceBackupSnapshot(snapshot);
  assert.equal(upgraded.schemaVersion, 2);
  assert.equal(upgraded.syncMetadata.preferencesRevision, 1);
  assert.equal(upgraded.creatorSpaceData.personalAttempts.length, 1);
  assert.deepEqual(upgraded.creatorSpaceData.deletedQuizzes, []);
});

test("legacy snapshot v1 drops personal history when its opt-in is OFF", () => {
  const snapshot = {
    schemaVersion: 1,
    createdAt: "2027-01-01T12:00:00.000Z",
    sourceSpaceId: "space-1",
    preferences: {
      defaultCreatorName: null,
      locale: "en",
      defaultIsPublic: false,
      syncPersonalHistory: false,
    },
    localData: { quizzes: [], attempts: [], playerName: "" },
    creatorSpaceData: {
      quizzes: [],
      personalAttempts: [{
        id: "history-1",
        quizId: "quiz-1",
        quizTitle: "Quiz",
        playerName: "Player",
        score: 1,
        totalQuestions: 1,
        percentage: 100,
        durationSeconds: 10,
        answers: [1],
        completedAt: "2027-01-01T12:00:00.000Z",
      }],
    },
  };
  const upgraded = validateCreatorSpaceBackupSnapshot(snapshot);
  assert.equal(upgraded.schemaVersion, 2);
  assert.deepEqual(upgraded.creatorSpaceData.personalAttempts, []);
});

test("snapshot schema rejects unknown fields, malformed data, and opt-out history", () => {
  const validSnapshot = {
    schemaVersion: 1,
    createdAt: "2027-01-01T12:00:00.000Z",
    sourceSpaceId: "space-1",
    preferences: {
      defaultCreatorName: null,
      locale: "en",
      defaultIsPublic: false,
      syncPersonalHistory: false,
    },
    localData: { quizzes: [], attempts: [], playerName: "" },
    creatorSpaceData: { quizzes: [], personalAttempts: [] },
  };
  assert.throws(() =>
    validateCreatorSpaceBackupSnapshot({
      ...validSnapshot,
      deviceSessionToken: "must-not-be-backed-up",
    }),
  );
  assert.throws(() =>
    validateCreatorSpaceBackupSnapshot({
      ...validSnapshot,
      preferences: { ...validSnapshot.preferences, locale: "xx" },
    }),
  );
  assert.throws(() =>
    validateCreatorSpaceBackupSnapshot({
      ...validSnapshot,
      schemaVersion: 2,
      syncMetadata: { preferencesRevision: 1 },
      creatorSpaceData: {
        ...validSnapshot.creatorSpaceData,
        deletedQuizzes: [],
        personalAttempts: [{
          id: "history-1",
          quizId: "quiz-1",
          quizTitle: "Quiz",
          playerName: "Player",
          score: 1,
          totalQuestions: 1,
          percentage: 100,
          durationSeconds: 10,
          answers: [1],
          completedAt: "2027-01-01T12:00:00.000Z",
        }],
      },
    }),
  );
});
