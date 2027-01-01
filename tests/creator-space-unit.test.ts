import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  generatePairingConfirmationCode,
  generatePairingSecret,
  generateRecoveryCode,
  generateSpaceRecoveryKey,
  hashPairingSecret,
  hashSpaceRecoveryKeyId,
  hashSpaceRecoverySecret,
  normalizePairingConfirmationCode,
  parseSpaceRecoveryKey,
  summarizeUserAgent,
  verifySpaceRecoverySecret,
} from "../src/worker/crypto.ts";
import { buildQrPayload } from "../src/worker/creatorSpaceService.ts";
import {
  createCreatorSpaceSchema,
  decidePairingSchema,
  inspectPairingSchema,
  legacyQuizClaimSchema,
  localImportSchema,
  personalHistorySyncSchema,
  pairingSecretSchema,
  renameDeviceSchema,
  revokeAllDevicesSchema,
  spaceRecoverSchema,
  updateSpacePreferencesSchema,
} from "../src/shared/validation.ts";

describe("Creator Space crypto, QR payload, and validation units", () => {
  test("generateSpaceRecoveryKey produces high-entropy FCS-* keys distinct from legacy FC-* codes", async () => {
    const legacy = generateRecoveryCode();
    const k1 = generateSpaceRecoveryKey();
    const k2 = generateSpaceRecoveryKey();

    assert.match(legacy, /^FC-/);
    assert.match(
      k1.recoveryKey,
      /^FCS-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}(-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}){8}$/,
    );
    assert.equal(k1.keyId.length, 8);
    assert.equal(k1.secret.length, 28);
    assert.notEqual(k1.recoveryKey, k2.recoveryKey);
    assert.notEqual(k1.keyId, k2.keyId);

    const parsed = parseSpaceRecoveryKey(k1.recoveryKey);
    assert.deepEqual(parsed, { keyId: k1.keyId, secret: k1.secret });

    // Case- and separator-insensitive parsing
    const lowercase = k1.recoveryKey.toLowerCase().replaceAll("-", " ");
    assert.deepEqual(parseSpaceRecoveryKey(lowercase), {
      keyId: k1.keyId,
      secret: k1.secret,
    });

    // Rejects legacy codes, malformed keys, ambiguous characters (0, 1, I, L, O)
    assert.equal(parseSpaceRecoveryKey(legacy), null);
    assert.equal(parseSpaceRecoveryKey("FCS-AAAA-BBBB"), null);
    assert.equal(
      parseSpaceRecoveryKey("FCS-0000-1111-IIII-LLLL-OOOO-AAAA-BBBB-CCCC-DDDD"),
      null,
    );

    const lookup1 = await hashSpaceRecoveryKeyId(k1.keyId);
    const lookup2 = await hashSpaceRecoveryKeyId(k1.keyId.toLowerCase());
    assert.equal(lookup1, lookup2);
    assert.match(lookup1, /^[0-9a-f]{64}$/);
    assert.notEqual(lookup1, await hashSpaceRecoveryKeyId(k2.keyId));

    const verifier = await hashSpaceRecoverySecret(k1.secret);
    assert.match(verifier, /^pbkdf2-sha256:100000:[0-9a-f]{32}:[0-9a-f]{64}$/);
    assert.equal(await verifySpaceRecoverySecret(k1.secret, verifier), true);
    assert.equal(await verifySpaceRecoverySecret(k2.secret, verifier), false);
    assert.equal(
      await verifySpaceRecoverySecret(k1.secret, "scrypt:legacy:deadbeef"),
      false,
    );
  });

  test("pairing codes, pairing secrets, and QR payload stay secret-safe and URL-free", async () => {
    const code = generatePairingConfirmationCode();
    assert.match(
      code,
      /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{3}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{3}$/,
    );
    assert.equal(normalizePairingConfirmationCode(code.toLowerCase()), code);
    assert.equal(
      normalizePairingConfirmationCode(code.replace("-", " ")),
      code,
    );
    assert.equal(normalizePairingConfirmationCode("000-111"), "");
    assert.equal(normalizePairingConfirmationCode("ABC"), "");

    const secret = generatePairingSecret();
    assert.ok(secret.length >= 32);
    const hashA = await hashPairingSecret(secret);
    const hashB = await hashPairingSecret(secret);
    assert.equal(hashA, hashB);
    assert.match(hashA, /^[0-9a-f]{64}$/);
    assert.notEqual(hashA, secret);

    const qr = buildQrPayload(code, secret);
    assert.equal(qr, `fc-pair-v1:${code}:${secret}`);
    assert.equal(/^https?:/i.test(qr), false);
    assert.equal(qr.includes("FCS-"), false);
  });

  test("summarizeUserAgent returns broad non-fingerprinting labels", () => {
    assert.equal(summarizeUserAgent(null), "Unknown browser");
    assert.equal(
      summarizeUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1",
      ),
      "Safari on iPhone",
    );
    assert.equal(
      summarizeUserAgent(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36",
      ),
      "Chrome on Android",
    );
    assert.equal(
      summarizeUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0",
      ),
      "Edge on Windows",
    );
    assert.equal(
      summarizeUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:130.0) Gecko/20100101 Firefox/130.0",
      ),
      "Firefox on Mac",
    );
  });

  test("personal history sync validation accepts only safe, self-consistent snapshots", () => {
    const valid = {
      id: "attempt-local-001",
      quizId: "quiz-local-001",
      quizTitle: "Weekend favourites",
      playerName: "Maya",
      score: 2,
      totalQuestions: 3,
      percentage: 67,
      durationSeconds: 24,
      answers: [0, 1, 2],
      completedAt: new Date().toISOString(),
    };
    assert.equal(
      personalHistorySyncSchema.safeParse({ attempts: [valid] }).success,
      true,
    );
    assert.equal(
      personalHistorySyncSchema.safeParse({
        attempts: [{ ...valid, percentage: 99 }],
      }).success,
      false,
    );
    assert.equal(
      personalHistorySyncSchema.safeParse({
        attempts: [{ ...valid, playerName: "Admin" }],
      }).success,
      false,
    );
    assert.equal(
      personalHistorySyncSchema.safeParse({
        attempts: [{ ...valid, answers: [0] }],
      }).success,
      false,
    );
  });

  test("Creator Space Zod schemas enforce strictness, confirmation flags, and cross-field rules", () => {
    assert.equal(
      createCreatorSpaceSchema.safeParse({
        deviceLabel: "My Laptop",
        defaultCreatorName: "Maya",
        locale: "en",
        defaultIsPublic: false,
      }).success,
      true,
    );
    assert.equal(
      createCreatorSpaceSchema.safeParse({
        deviceLabel: "Admin laptop",
        defaultCreatorName: "Admin",
      }).success,
      false,
    );
    assert.equal(
      createCreatorSpaceSchema.safeParse({ unexpected: true }).success,
      false,
    );

    assert.equal(
      updateSpacePreferencesSchema.safeParse({ expectedRevision: 1 }).success,
      false,
    );
    assert.equal(
      updateSpacePreferencesSchema.safeParse({
        expectedRevision: 1,
        locale: "hi",
      }).success,
      true,
    );
    assert.equal(
      updateSpacePreferencesSchema.safeParse({
        expectedRevision: 0,
        locale: "en",
      }).success,
      false,
    );

    assert.equal(renameDeviceSchema.safeParse({ label: "   " }).success, false);
    assert.equal(
      renameDeviceSchema.safeParse({ label: "x".repeat(49) }).success,
      false,
    );

    assert.equal(
      revokeAllDevicesSchema.safeParse({ confirm: false }).success,
      false,
    );
    assert.equal(
      revokeAllDevicesSchema.safeParse({ confirm: true }).success,
      true,
    );

    assert.equal(
      pairingSecretSchema.safeParse({ pairingSecret: "short" }).success,
      false,
    );
    assert.equal(inspectPairingSchema.safeParse({}).success, false);
    assert.equal(
      inspectPairingSchema.safeParse({
        confirmationCode: "ABC-DEF",
        qrPayload: "fc-pair-v1:ABC-DEF:" + "x".repeat(32),
      }).success,
      false,
    );
    assert.equal(
      inspectPairingSchema.safeParse({ confirmationCode: "ABC-DEF" }).success,
      true,
    );

    assert.equal(
      decidePairingSchema.safeParse({
        pairingId: "00000000-0000-4000-8000-000000000001",
        confirmationCode: "ABC-DEF",
        decision: "approve",
      }).success,
      true,
    );
    assert.equal(
      decidePairingSchema.safeParse({
        pairingId: "not-a-uuid",
        confirmationCode: "ABC-DEF",
        decision: "approve",
      }).success,
      false,
    );

    assert.equal(
      spaceRecoverSchema.safeParse({ recoveryKey: "FCS-short" }).success,
      false,
    );

    assert.equal(
      legacyQuizClaimSchema.safeParse({ slug: "valid_slug", confirm: false })
        .success,
      false,
    );
    assert.equal(
      legacyQuizClaimSchema.safeParse({ slug: "valid_slug", confirm: true })
        .success,
      true,
    );

    assert.equal(
      localImportSchema.safeParse({ sourceKey: "local", items: [] }).success,
      false,
    );
    assert.equal(
      localImportSchema.safeParse({
        sourceKey: "local",
        items: [
          {
            dedupKey: "k1",
            recordType: "creator_preference",
            payload: { defaultCreatorName: "Maya" },
          },
        ],
      }).success,
      true,
    );
  });
});
