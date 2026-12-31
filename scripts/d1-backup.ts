import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, resolve } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const MAGIC = Buffer.from("FCDB1");
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MIN_PASSPHRASE_LENGTH = 20;
const RESTORE_TARGET_PATTERN = /^friendcheck-recovery-[a-z0-9-]{1,48}$/;

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) throw new Error(`Backup passphrase must contain at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  return scryptSync(passphrase, salt, 32, { N: 1 << 15, maxmem: 64 * 1024 * 1024 });
}

export function encryptSqlBackup(sql: string, passphrase: string): Buffer {
  if (!sql.trim()) throw new Error("Refusing to encrypt an empty SQL export.");
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  const ciphertext = Buffer.concat([cipher.update(sql, "utf8"), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptSqlBackup(payload: Buffer, passphrase: string): string {
  const headerLength = MAGIC.length + SALT_BYTES + IV_BYTES + TAG_BYTES;
  if (payload.length <= headerLength || !payload.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error("Invalid FriendCheck encrypted backup format.");
  let offset = MAGIC.length;
  const salt = payload.subarray(offset, offset += SALT_BYTES);
  const iv = payload.subarray(offset, offset += IV_BYTES);
  const tag = payload.subarray(offset, offset += TAG_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(offset)), decipher.final()]).toString("utf8");
}

export function validateRestoreTarget(databaseName: string): void {
  if (!RESTORE_TARGET_PATTERN.test(databaseName)) throw new Error("Restore target must be a separate friendcheck-recovery-<label> database; production, preview, and local targets are forbidden.");
}

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: "inherit", shell: false });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} exited with status ${code ?? "unknown"}`)));
  });
}

function getPassphrase(): string {
  const value = process.env.FRIENDCHECK_BACKUP_PASSPHRASE;
  if (!value || value.length < MIN_PASSPHRASE_LENGTH) throw new Error("Set FRIENDCHECK_BACKUP_PASSPHRASE to a strong secret (at least 20 characters); never store it in the repository or shell history.");
  return value;
}

async function exportProduction(outputArgument?: string): Promise<void> {
  const passphrase = getPassphrase();
  const tempDir = await mkdtemp(resolve(tmpdir(), "friendcheck-d1-export-"));
  const plaintextPath = resolve(tempDir, "production.sql");
  const timestamp = new Date().toISOString().replaceAll(":", "").replaceAll(".", "");
  const outputPath = resolve(outputArgument ?? `friendcheck-prod-${timestamp}.sql.enc`);
  try {
    await run("npx", ["wrangler", "d1", "export", "friendcheck-prod", "--remote", "--env", "production", "--output", plaintextPath]);
    const encrypted = encryptSqlBackup(await readFile(plaintextPath, "utf8"), passphrase);
    await writeFile(outputPath, encrypted, { mode: 0o600, flag: "wx" });
    console.info(`Encrypted D1 backup written: ${basename(outputPath)}`);
    console.info("Move it to encrypted storage under your control. No cloud copy is uploaded.");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function restoreToRecovery(fileArgument?: string, databaseArgument?: string): Promise<void> {
  if (!fileArgument || !databaseArgument) throw new Error("Usage: npm run db:restore:recovery -- <backup.sql.enc> <friendcheck-recovery-label>");
  validateRestoreTarget(databaseArgument);
  const sql = decryptSqlBackup(await readFile(resolve(fileArgument)), getPassphrase());
  const tempDir = await mkdtemp(resolve(tmpdir(), "friendcheck-d1-restore-"));
  const plaintextPath = resolve(tempDir, "restore.sql");
  try {
    await writeFile(plaintextPath, sql, { mode: 0o600, flag: "wx" });
    console.warn(`Restoring into separate remote database "${databaseArgument}". Production is not modified.`);
    await run("npx", ["wrangler", "d1", "execute", databaseArgument, "--remote", "--file", plaintextPath]);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (command === "export-production") return exportProduction(args[0]);
  if (command === "restore-to-recovery") return restoreToRecovery(args[0], args[1]);
  throw new Error("Expected export-production [output.sql.enc] or restore-to-recovery <backup.sql.enc> <friendcheck-recovery-label>.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
