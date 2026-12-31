import test from "node:test";
import assert from "node:assert/strict";
import { decryptSqlBackup, encryptSqlBackup, validateRestoreTarget } from "../scripts/d1-backup.ts";

test("encrypted D1 backup round-trips and authenticates contents", () => {
  const sql = "CREATE TABLE sample (id INTEGER PRIMARY KEY); INSERT INTO sample VALUES (1);";
  const passphrase = "a-long-test-only-backup-passphrase";
  const first = encryptSqlBackup(sql, passphrase);
  assert.notDeepEqual(first, encryptSqlBackup(sql, passphrase));
  assert.equal(decryptSqlBackup(first, passphrase), sql);
  assert.throws(() => decryptSqlBackup(first, "a-different-test-passphrase"));
  const tampered = Buffer.from(first);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decryptSqlBackup(tampered, passphrase));
});

test("encrypted backup rejects malformed, empty, and weak inputs", () => {
  assert.throws(() => encryptSqlBackup("", "a-long-test-only-backup-passphrase"), /empty/);
  assert.throws(() => encryptSqlBackup("SELECT 1;", "short"), /at least 20/);
  assert.throws(() => decryptSqlBackup(Buffer.from("not-a-backup"), "a-long-test-only-backup-passphrase"), /Invalid/);
});

test("restore target is restricted to separately named recovery databases", () => {
  assert.equal(validateRestoreTarget("friendcheck-recovery-drill"), undefined);
  for (const name of ["friendcheck-prod", "friendcheck-preview", "friendcheck-local", "friendcheck-recovery", "../friendcheck-recovery-x"]) {
    assert.throws(() => validateRestoreTarget(name), /separate friendcheck-recovery/);
  }
});
