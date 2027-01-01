import {
  PAIRING_TTL_MS,
  SPACE_SESSION_TTL_MS,
  generateOpaqueToken,
  generatePairingConfirmationCode,
  generatePairingSecret,
  generateSpaceRecoveryKey,
  generateUuid,
  hashPairingSecret,
  hashSpaceRecoveryKeyId,
  hashSpaceRecoverySecret,
  hashToken,
  normalizePairingConfirmationCode,
  parseSpaceRecoveryKey,
  summarizeUserAgent,
  verifyRecoveryCode,
  verifySpaceRecoverySecret,
} from "./crypto.ts";
import { AppHttpError } from "./http.ts";
import { isAcceptableNickname } from "../shared/validation.ts";
import type {
  CreateCreatorSpaceInput,
  DecidePairingInput,
  InspectPairingInput,
  LegacyQuizClaimInput,
  LocalImportInput,
  PersonalAttemptInput,
  PersonalHistorySyncInput,
  SpaceRecoverInput,
  StartPairingInput,
  UpdateSpacePreferencesInput,
} from "../shared/validation.ts";

const MAX_SPACE_RECOVERY_FAILURES = 5;
const SPACE_RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;
const LAST_SEEN_UPDATE_INTERVAL_MS = 5 * 60 * 1000;
const PAIRING_CLEANUP_BATCH_SIZE = 200;
const SPACE_SESSION_CLEANUP_BATCH_SIZE = 200;
const PAIRING_EXPIRED_RETENTION_MS = 60 * 60 * 1000;
const SPACE_SESSION_REVOKED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const QR_PAYLOAD_PREFIX = "fc-pair-v1:";

export interface CreatorSpacePreferencesDto {
  defaultCreatorName: string | null;
  locale: "en" | "hi";
  defaultIsPublic: boolean;
  syncPersonalHistory: boolean;
}

export interface PersonalAttemptDto {
  id: string;
  quizId: string;
  quizTitle: string;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  answers: number[];
  completedAt: string;
}

export interface CreatorDeviceDto {
  id: string;
  label: string;
  deviceSummary: string;
  status: "active" | "expired" | "revoked";
  isCurrent: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface CreatorSpaceSummaryDto {
  id: string;
  revision: number;
  preferences: CreatorSpacePreferencesDto;
  entitlementTier: "free";
  status: "active" | "disabled";
  activeDeviceCount: number;
  quizCount: number;
  recoveryKeyVersion: number;
  currentDevice: CreatorDeviceDto;
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedSpaceSession {
  sessionId: string;
  deviceId: string;
  spaceId: string;
  deviceLabel: string;
  deviceSummary: string;
  deviceCreatedAt: number;
  deviceLastSeenAt: number;
  sessionExpiresAt: number;
}

export interface SpaceQuizSummaryDto {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  creatorName: string;
  coverKey: string | null;
  locale: string;
  isPublic: boolean;
  isClosed: boolean;
  isLocked: boolean;
  revision: number;
  questionCount: number;
  submissionCount: number;
  averagePercentage: number | null;
  claimMethod: "created" | "legacy_session" | "legacy_recovery_code";
  claimedAt: string;
  createdAt: string;
  updatedAt: string;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "");
}

function isUniqueError(error: unknown): boolean {
  return /UNIQUE constraint failed/i.test(errorMessage(error));
}

function normalizeDefaultLabel(
  provided: string | undefined,
  deviceSummary: string,
): string {
  const cleaned = provided?.trim();
  if (cleaned && cleaned.length > 0) return cleaned.slice(0, 48);
  return deviceSummary.slice(0, 48);
}

function parseQrPayload(
  raw: string,
): { confirmationCode: string; pairingSecret: string } | null {
  if (!raw.startsWith(QR_PAYLOAD_PREFIX)) return null;
  const rest = raw.slice(QR_PAYLOAD_PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 2) return null;
  const confirmationCode = normalizePairingConfirmationCode(parts[0] ?? "");
  const pairingSecret = (parts[1] ?? "").trim();
  if (
    !confirmationCode ||
    pairingSecret.length < 24 ||
    pairingSecret.length > 128
  ) {
    return null;
  }
  return { confirmationCode, pairingSecret };
}

export function buildQrPayload(
  confirmationCode: string,
  pairingSecret: string,
): string {
  return `${QR_PAYLOAD_PREFIX}${confirmationCode}:${pairingSecret}`;
}

export async function resolveSpaceSession(
  db: D1Database,
  rawToken: string | undefined,
  nowMs = Date.now(),
): Promise<AuthenticatedSpaceSession | null> {
  if (!rawToken || rawToken.length < 24) return null;
  const tokenHash = await hashToken(rawToken);

  const row = await db
    .prepare(
      `SELECT
         s.id AS session_id,
         s.device_id,
         s.space_id,
         s.expires_at,
         s.last_seen_at AS session_last_seen_at,
         d.label AS device_label,
         d.device_summary,
         d.created_at AS device_created_at,
         d.last_seen_at AS device_last_seen_at
       FROM creator_device_sessions s
       INNER JOIN creator_devices d ON d.id = s.device_id
       INNER JOIN creator_spaces sp ON sp.id = s.space_id
       WHERE s.token_hash = ?1
         AND s.revoked_at IS NULL
         AND s.expires_at > ?2
         AND d.status = 'active'
         AND d.revoked_at IS NULL
         AND sp.status = 'active'
       LIMIT 1`,
    )
    .bind(tokenHash, nowMs)
    .first<{
      session_id: string;
      device_id: string;
      space_id: string;
      expires_at: number;
      session_last_seen_at: number;
      device_label: string;
      device_summary: string;
      device_created_at: number;
      device_last_seen_at: number;
    }>();

  if (!row) return null;

  return {
    sessionId: row.session_id,
    deviceId: row.device_id,
    spaceId: row.space_id,
    deviceLabel: row.device_label,
    deviceSummary: row.device_summary,
    deviceCreatedAt: Number(row.device_created_at),
    deviceLastSeenAt: Number(row.device_last_seen_at),
    sessionExpiresAt: Number(row.expires_at),
  };
}

/**
 * Extend a valid device session on authenticated API activity.
 * The five-minute write throttle keeps D1 writes bounded. Revoked, expired,
 * inactive-device, and inactive-Space credentials are never refreshed.
 */
export async function refreshSpaceSession(
  db: D1Database,
  rawToken: string | undefined,
  nowMs = Date.now(),
): Promise<Date | null> {
  if (!rawToken || rawToken.length < 24) return null;
  const tokenHash = await hashToken(rawToken);
  const nextExpiry = nowMs + SPACE_SESSION_TTL_MS;
  const row = await db
    .prepare(
      `UPDATE creator_device_sessions
       SET last_seen_at = ?2, expires_at = ?3
       WHERE token_hash = ?1
         AND revoked_at IS NULL
         AND expires_at > ?2
         AND last_seen_at <= ?4
         AND EXISTS (
           SELECT 1 FROM creator_devices d
           INNER JOIN creator_spaces sp ON sp.id = d.space_id
           WHERE d.id = creator_device_sessions.device_id
             AND d.space_id = creator_device_sessions.space_id
             AND d.status = 'active' AND d.revoked_at IS NULL
             AND sp.status = 'active'
         )
       RETURNING device_id, expires_at`,
    )
    .bind(tokenHash, nowMs, nextExpiry, nowMs - LAST_SEEN_UPDATE_INTERVAL_MS)
    .first<{ device_id: string; expires_at: number }>();

  if (!row) return null;

  await db
    .prepare(
      `UPDATE creator_devices
       SET last_seen_at = ?2
       WHERE id = ?1 AND status = 'active' AND revoked_at IS NULL`,
    )
    .bind(row.device_id, nowMs)
    .run();

  // Re-check after the writes so a concurrent revocation that committed
  // during refresh prevents the middleware from reissuing the cookie.
  const stillActive = await db
    .prepare(
      `SELECT s.expires_at
       FROM creator_device_sessions s
       INNER JOIN creator_devices d ON d.id = s.device_id AND d.space_id = s.space_id
       INNER JOIN creator_spaces sp ON sp.id = s.space_id
       WHERE s.token_hash = ?1 AND s.revoked_at IS NULL AND s.expires_at > ?2
         AND d.status = 'active' AND d.revoked_at IS NULL
         AND sp.status = 'active'
       LIMIT 1`,
    )
    .bind(tokenHash, nowMs)
    .first<{ expires_at: number }>();

  return stillActive ? new Date(Number(stillActive.expires_at)) : null;
}

export async function requireSpaceSession(
  db: D1Database,
  rawToken: string | undefined,
): Promise<AuthenticatedSpaceSession> {
  const session = await resolveSpaceSession(db, rawToken);
  if (!session) {
    throw new AppHttpError(
      401,
      "Creator Space authorization required. Create a Space, link this device, or recover access.",
    );
  }
  return session;
}

export async function getCreatorSpaceSummary(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<CreatorSpaceSummaryDto> {
  const row = await db
    .prepare(
      `SELECT
         sp.id,
         sp.revision,
         sp.default_creator_name,
         sp.locale,
         sp.default_is_public,
         sp.sync_personal_history,
         sp.entitlement_tier,
         sp.status,
         sp.created_at,
         sp.updated_at,
         (SELECT COUNT(DISTINCT d.id)
          FROM creator_devices d
          INNER JOIN creator_device_sessions s ON s.device_id = d.id AND s.space_id = d.space_id
          WHERE d.space_id = sp.id AND d.status = 'active' AND d.revoked_at IS NULL
            AND s.revoked_at IS NULL AND s.expires_at > ?2) AS active_device_count,
         (SELECT COUNT(*) FROM quiz_space_ownership qso
          INNER JOIN quizzes q ON q.id = qso.quiz_id
          WHERE qso.space_id = sp.id AND q.deleted_at IS NULL) AS quiz_count,
         COALESCE((SELECT r.key_version FROM creator_space_recovery r
          WHERE r.space_id = sp.id AND r.status = 'active' LIMIT 1), 1) AS recovery_key_version
       FROM creator_spaces sp
       WHERE sp.id = ?1
       LIMIT 1`,
    )
    .bind(session.spaceId, Date.now())
    .first<{
      id: string;
      revision: number;
      default_creator_name: string | null;
      locale: "en" | "hi";
      default_is_public: number;
      sync_personal_history: number;
      entitlement_tier: "free";
      status: "active" | "disabled";
      created_at: number;
      updated_at: number;
      active_device_count: number;
      quiz_count: number;
      recovery_key_version: number;
    }>();

  if (!row) {
    throw new AppHttpError(404, "Creator Space not found.");
  }

  return {
    id: row.id,
    revision: Number(row.revision),
    preferences: {
      defaultCreatorName: row.default_creator_name,
      locale: row.locale,
      defaultIsPublic: Boolean(row.default_is_public),
      syncPersonalHistory: Boolean(row.sync_personal_history),
    },
    entitlementTier: row.entitlement_tier,
    status: row.status,
    activeDeviceCount: Number(row.active_device_count),
    quizCount: Number(row.quiz_count),
    recoveryKeyVersion: Number(row.recovery_key_version),
    currentDevice: {
      id: session.deviceId,
      label: session.deviceLabel,
      deviceSummary: session.deviceSummary,
      status: "active",
      isCurrent: true,
      createdAt: new Date(session.deviceCreatedAt).toISOString(),
      lastSeenAt: new Date(session.deviceLastSeenAt).toISOString(),
      expiresAt: new Date(session.sessionExpiresAt).toISOString(),
      revokedAt: null,
    },
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  };
}

export async function createCreatorSpace(
  db: D1Database,
  input: CreateCreatorSpaceInput,
  userAgent: string | null,
): Promise<{
  space: CreatorSpaceSummaryDto;
  recoveryKey: string;
  sessionToken: string;
  sessionExpiresAt: Date;
}> {
  const nowMs = Date.now();
  const expiresAtMs = nowMs + SPACE_SESSION_TTL_MS;
  const spaceId = generateUuid();
  const deviceId = generateUuid();
  const sessionId = generateUuid();
  const recoveryRowId = generateUuid();
  const deviceSummary = summarizeUserAgent(userAgent);
  const deviceLabel = normalizeDefaultLabel(input.deviceLabel, deviceSummary);
  const sessionToken = generateOpaqueToken();
  const tokenHash = await hashToken(sessionToken);
  const { recoveryKey, keyId, secret } = generateSpaceRecoveryKey();
  const keyLookupHash = await hashSpaceRecoveryKeyId(keyId);
  const verifierHash = await hashSpaceRecoverySecret(secret);
  const defaultCreatorName = input.defaultCreatorName?.trim() || null;
  const locale = input.locale ?? "en";
  const defaultIsPublic = input.defaultIsPublic ? 1 : 0;

  await db.batch([
    db
      .prepare(
        `INSERT INTO creator_spaces (
          id, revision, default_creator_name, locale, default_is_public,
          entitlement_tier, status, created_at, updated_at
        ) VALUES (?1, 1, ?2, ?3, ?4, 'free', 'active', ?5, ?5)`,
      )
      .bind(spaceId, defaultCreatorName, locale, defaultIsPublic, nowMs),
    db
      .prepare(
        `INSERT INTO creator_devices (
          id, space_id, label, device_summary, status, created_at, last_seen_at, revoked_at, revoked_reason
        ) VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, NULL, NULL)`,
      )
      .bind(deviceId, spaceId, deviceLabel, deviceSummary, nowMs),
    db
      .prepare(
        `INSERT INTO creator_device_sessions (
          id, device_id, space_id, token_hash, created_at, expires_at, last_seen_at, revoked_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, NULL)`,
      )
      .bind(sessionId, deviceId, spaceId, tokenHash, nowMs, expiresAtMs),
    db
      .prepare(
        `INSERT INTO creator_space_recovery (
          id, space_id, key_version, key_lookup_hash, verifier_hash,
          status, failed_attempts, locked_until, created_at, rotated_at
        ) VALUES (?1, ?2, 1, ?3, ?4, 'active', 0, NULL, ?5, NULL)`,
      )
      .bind(recoveryRowId, spaceId, keyLookupHash, verifierHash, nowMs),
  ]);

  const session: AuthenticatedSpaceSession = {
    sessionId,
    deviceId,
    spaceId,
    deviceLabel,
    deviceSummary,
    deviceCreatedAt: nowMs,
    deviceLastSeenAt: nowMs,
    sessionExpiresAt: expiresAtMs,
  };

  return {
    space: await getCreatorSpaceSummary(db, session),
    recoveryKey,
    sessionToken,
    sessionExpiresAt: new Date(expiresAtMs),
  };
}

export async function updateSpacePreferences(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: UpdateSpacePreferencesInput,
): Promise<CreatorSpaceSummaryDto> {
  const nowMs = Date.now();
  const sets: string[] = ["revision = revision + 1", "updated_at = ?1"];
  const params: unknown[] = [nowMs];
  let idx = 2;

  if (input.defaultCreatorName !== undefined) {
    sets.push(`default_creator_name = ?${idx++}`);
    const cleaned = input.defaultCreatorName?.trim();
    params.push(cleaned && cleaned.length > 0 ? cleaned : null);
  }
  if (input.locale !== undefined) {
    sets.push(`locale = ?${idx++}`);
    params.push(input.locale);
  }
  if (input.defaultIsPublic !== undefined) {
    sets.push(`default_is_public = ?${idx++}`);
    params.push(input.defaultIsPublic ? 1 : 0);
  }
  if (input.syncPersonalHistory !== undefined) {
    sets.push(`sync_personal_history = ?${idx++}`);
    params.push(input.syncPersonalHistory ? 1 : 0);
  }

  const spacePlaceholder = `?${idx++}`;
  const revPlaceholder = `?${idx++}`;
  params.push(session.spaceId, input.expectedRevision);

  const res = await db
    .prepare(
      `UPDATE creator_spaces
       SET ${sets.join(", ")}
       WHERE id = ${spacePlaceholder} AND revision = ${revPlaceholder}`,
    )
    .bind(...params)
    .run();

  if (Number(res.meta.changes ?? 0) === 0) {
    const serverState = await getCreatorSpaceSummary(db, session);
    throw new AppHttpError(
      409,
      "These preferences were updated on another device. Review the latest state and try again.",
      undefined,
      {
        code: "REVISION_CONFLICT",
        serverState,
      },
    );
  }

  return getCreatorSpaceSummary(db, session);
}

async function requirePersonalHistorySyncEnabled(
  db: D1Database,
  spaceId: string,
): Promise<void> {
  const row = await db
    .prepare(
      `SELECT sync_personal_history FROM creator_spaces
       WHERE id = ?1 AND status = 'active' LIMIT 1`,
    )
    .bind(spaceId)
    .first<{ sync_personal_history: number }>();
  if (!row || Number(row.sync_personal_history) !== 1) {
    throw new AppHttpError(
      409,
      "Enable personal attempt-history sync in Creator Space settings before syncing this data.",
    );
  }
}

export async function syncPersonalAttempts(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: PersonalHistorySyncInput,
): Promise<{ inserted: number; skipped: number }> {
  await requirePersonalHistorySyncEnabled(db, session.spaceId);
  const nowMs = Date.now();
  const statements = input.attempts.map((attempt: PersonalAttemptInput) => {
    const completedAt = Date.parse(attempt.completedAt);
    if (!Number.isFinite(completedAt) || completedAt > nowMs + 5 * 60 * 1000) {
      throw new AppHttpError(
        400,
        "A personal attempt has an invalid completion date.",
      );
    }
    return db
      .prepare(
        `INSERT OR IGNORE INTO creator_personal_attempts (
          id, space_id, source_attempt_id, source_device_id, quiz_id,
          quiz_title, player_name, score, total_questions, percentage,
          duration_seconds, answers_json, completed_at, imported_at
        )
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14
        WHERE EXISTS (
          SELECT 1 FROM creator_spaces
          WHERE id = ?2 AND status = 'active' AND sync_personal_history = 1
        )`,
      )
      .bind(
        generateUuid(),
        session.spaceId,
        attempt.id,
        session.deviceId,
        attempt.quizId,
        attempt.quizTitle,
        attempt.playerName,
        attempt.score,
        attempt.totalQuestions,
        attempt.percentage,
        attempt.durationSeconds,
        JSON.stringify(attempt.answers),
        completedAt,
        nowMs,
      );
  });

  const results = await db.batch(statements);
  const inserted = results.reduce(
    (total, result) => total + Number(result.meta.changes ?? 0),
    0,
  );
  if (inserted === 0) {
    // Distinguish idempotent duplicates from an opt-out that raced this batch.
    await requirePersonalHistorySyncEnabled(db, session.spaceId);
  }
  return { inserted, skipped: input.attempts.length - inserted };
}

export async function listPersonalAttempts(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  afterSequence = 0,
  pageSize = 50,
  throughSequence?: number,
): Promise<{
  attempts: PersonalAttemptDto[];
  nextCursor: number;
  hasMore: boolean;
  snapshotCursor: number;
}> {
  // Read-only owner access remains available when future synchronization is OFF.
  // The POST sync path still enforces the preference before accepting new records.
  const safeCursor = Math.max(
    0,
    Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(afterSequence)),
  );
  const safePageSize = Math.max(1, Math.min(100, Math.trunc(pageSize)));
  const maximum = await db
    .prepare(
      "SELECT COALESCE(MAX(sequence), 0) AS maximum_sequence FROM creator_personal_attempts WHERE space_id = ?1",
    )
    .bind(session.spaceId)
    .first<{ maximum_sequence: number }>();
  const currentMaximum = Math.max(0, Number(maximum?.maximum_sequence ?? 0));
  const snapshotCursor =
    throughSequence === undefined
      ? currentMaximum
      : Math.max(0, Math.min(currentMaximum, Math.trunc(throughSequence)));
  const { results } = await db
    .prepare(
      `SELECT sequence, source_attempt_id, quiz_id, quiz_title, player_name,
         score, total_questions, percentage, duration_seconds, answers_json,
         completed_at
       FROM creator_personal_attempts
       WHERE space_id = ?1 AND sequence > ?2 AND sequence <= ?3
       ORDER BY sequence ASC
       LIMIT ?4`,
    )
    .bind(session.spaceId, safeCursor, snapshotCursor, safePageSize + 1)
    .all<{
      sequence: number;
      source_attempt_id: string;
      quiz_id: string;
      quiz_title: string;
      player_name: string;
      score: number;
      total_questions: number;
      percentage: number;
      duration_seconds: number;
      answers_json: string;
      completed_at: number;
    }>();

  const rows = results ?? [];
  const hasMore = rows.length > safePageSize;
  const pageRows = rows.slice(0, safePageSize);
  const attempts = pageRows.map((row) => {
    let answers: number[] = [];
    try {
      const parsed: unknown = JSON.parse(row.answers_json);
      if (
        Array.isArray(parsed) &&
        parsed.every(
          (value) =>
            typeof value === "number" &&
            Number.isInteger(value) &&
            value >= 0 &&
            value <= 3,
        )
      ) {
        answers = parsed as number[];
      }
    } catch {
      answers = [];
    }
    return {
      id: row.source_attempt_id,
      quizId: row.quiz_id,
      quizTitle: row.quiz_title,
      playerName: row.player_name,
      score: Number(row.score),
      totalQuestions: Number(row.total_questions),
      percentage: Number(row.percentage),
      durationSeconds: Number(row.duration_seconds),
      answers,
      completedAt: new Date(Number(row.completed_at)).toISOString(),
    };
  });

  return {
    attempts,
    nextCursor:
      pageRows.length > 0
        ? Number(pageRows[pageRows.length - 1]!.sequence)
        : safeCursor,
    hasMore,
    snapshotCursor,
  };
}

export async function listSpaceDevices(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<CreatorDeviceDto[]> {
  const { results } = await db
    .prepare(
      `SELECT d.id, d.label, d.device_summary,
         CASE WHEN d.status = 'revoked' OR d.revoked_at IS NOT NULL THEN 'revoked'
              WHEN EXISTS (
                SELECT 1 FROM creator_device_sessions s
                WHERE s.device_id = d.id AND s.space_id = d.space_id
                  AND s.revoked_at IS NULL AND s.expires_at > ?2
              ) THEN 'active'
              ELSE 'expired' END AS effective_status,
         d.created_at, d.last_seen_at, d.revoked_at,
         (SELECT MAX(s.expires_at) FROM creator_device_sessions s
          WHERE s.device_id = d.id AND s.space_id = d.space_id AND s.revoked_at IS NULL) AS expires_at
       FROM creator_devices d
       WHERE d.space_id = ?1
       ORDER BY effective_status ASC, d.last_seen_at DESC, d.created_at DESC`,
    )
    .bind(session.spaceId, Date.now())
    .all<{
      id: string;
      label: string;
      device_summary: string;
      effective_status: "active" | "expired" | "revoked";
      created_at: number;
      last_seen_at: number;
      revoked_at: number | null;
      expires_at: number | null;
    }>();

  return (results ?? []).map((row) => ({
    id: row.id,
    label: row.label,
    deviceSummary: row.device_summary,
    status: row.effective_status,
    isCurrent: row.id === session.deviceId,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    lastSeenAt: new Date(Number(row.last_seen_at)).toISOString(),
    expiresAt:
      row.expires_at === null
        ? null
        : new Date(Number(row.expires_at)).toISOString(),
    revokedAt:
      row.revoked_at === null
        ? null
        : new Date(Number(row.revoked_at)).toISOString(),
  }));
}

export async function renameSpaceDevice(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  deviceId: string,
  label: string,
): Promise<CreatorDeviceDto> {
  const cleanedLabel = label.trim().slice(0, 48);
  const res = await db
    .prepare(
      `UPDATE creator_devices
       SET label = ?1
       WHERE id = ?2 AND space_id = ?3`,
    )
    .bind(cleanedLabel, deviceId, session.spaceId)
    .run();

  if (Number(res.meta.changes ?? 0) === 0) {
    throw new AppHttpError(404, "Linked device not found.");
  }

  const row = await db
    .prepare(
      `SELECT d.id, d.label, d.device_summary,
         CASE WHEN d.status = 'revoked' OR d.revoked_at IS NOT NULL THEN 'revoked'
              WHEN EXISTS (
                SELECT 1 FROM creator_device_sessions s
                WHERE s.device_id = d.id AND s.space_id = d.space_id
                  AND s.revoked_at IS NULL AND s.expires_at > ?3
              ) THEN 'active'
              ELSE 'expired' END AS effective_status,
         d.created_at, d.last_seen_at, d.revoked_at,
         (SELECT MAX(s.expires_at) FROM creator_device_sessions s
          WHERE s.device_id = d.id AND s.space_id = d.space_id AND s.revoked_at IS NULL) AS expires_at
       FROM creator_devices d
       WHERE d.id = ?1 AND d.space_id = ?2
       LIMIT 1`,
    )
    .bind(deviceId, session.spaceId, Date.now())
    .first<{
      id: string;
      label: string;
      device_summary: string;
      effective_status: "active" | "expired" | "revoked";
      created_at: number;
      last_seen_at: number;
      revoked_at: number | null;
      expires_at: number | null;
    }>();

  if (!row) {
    throw new AppHttpError(404, "Linked device not found.");
  }

  return {
    id: row.id,
    label: row.label,
    deviceSummary: row.device_summary,
    status: row.effective_status,
    isCurrent: row.id === session.deviceId,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    lastSeenAt: new Date(Number(row.last_seen_at)).toISOString(),
    expiresAt:
      row.expires_at === null
        ? null
        : new Date(Number(row.expires_at)).toISOString(),
    revokedAt:
      row.revoked_at === null
        ? null
        : new Date(Number(row.revoked_at)).toISOString(),
  };
}

export async function revokeSpaceDevice(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  deviceId: string,
): Promise<{ revokedSelf: boolean }> {
  const nowMs = Date.now();
  const [deviceRes] = await db.batch([
    db
      .prepare(
        `UPDATE creator_devices
         SET status = 'revoked', revoked_at = COALESCE(revoked_at, ?3), revoked_reason = COALESCE(revoked_reason, 'manual_revoke')
         WHERE id = ?1 AND space_id = ?2`,
      )
      .bind(deviceId, session.spaceId, nowMs),
    db
      .prepare(
        `UPDATE creator_device_sessions
         SET revoked_at = COALESCE(revoked_at, ?3)
         WHERE device_id = ?1 AND space_id = ?2 AND revoked_at IS NULL`,
      )
      .bind(deviceId, session.spaceId, nowMs),
  ]);

  if (Number(deviceRes?.meta.changes ?? 0) === 0) {
    throw new AppHttpError(404, "Linked device not found.");
  }

  return { revokedSelf: deviceId === session.deviceId };
}

export async function revokeOtherSpaceDevices(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<{ revokedCount: number }> {
  const nowMs = Date.now();
  const [deviceRes] = await db.batch([
    db
      .prepare(
        `UPDATE creator_devices
         SET status = 'revoked', revoked_at = ?3, revoked_reason = 'revoke_others'
         WHERE space_id = ?1 AND id != ?2 AND status = 'active'`,
      )
      .bind(session.spaceId, session.deviceId, nowMs),
    db
      .prepare(
        `UPDATE creator_device_sessions
         SET revoked_at = ?3
         WHERE space_id = ?1 AND device_id != ?2 AND revoked_at IS NULL`,
      )
      .bind(session.spaceId, session.deviceId, nowMs),
  ]);

  return { revokedCount: Number(deviceRes?.meta.changes ?? 0) };
}

export async function revokeAllSpaceDevices(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<{ revokedCount: number }> {
  const nowMs = Date.now();
  const [deviceRes] = await db.batch([
    db
      .prepare(
        `UPDATE creator_devices
         SET status = 'revoked', revoked_at = ?2, revoked_reason = 'revoke_all'
         WHERE space_id = ?1 AND status = 'active'`,
      )
      .bind(session.spaceId, nowMs),
    db
      .prepare(
        `UPDATE creator_device_sessions
         SET revoked_at = ?2
         WHERE space_id = ?1 AND revoked_at IS NULL`,
      )
      .bind(session.spaceId, nowMs),
  ]);

  return { revokedCount: Number(deviceRes?.meta.changes ?? 0) };
}

export async function startDevicePairing(
  db: D1Database,
  input: StartPairingInput,
  userAgent: string | null,
): Promise<{
  pairingId: string;
  pairingSecret: string;
  confirmationCode: string;
  qrPayload: string;
  expiresAt: string;
}> {
  const nowMs = Date.now();
  const expiresAtMs = nowMs + PAIRING_TTL_MS;
  const deviceSummary = summarizeUserAgent(userAgent);
  const requesterLabel = normalizeDefaultLabel(
    input.deviceLabel,
    deviceSummary,
  );
  const pairingSecret = generatePairingSecret();
  const secretHash = await hashPairingSecret(pairingSecret);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const pairingId = generateUuid();
    const confirmationCode = generatePairingConfirmationCode();
    try {
      await db
        .prepare(
          `INSERT INTO device_pairings (
            id, secret_hash, confirmation_code, requester_label, requester_device_summary,
            status, created_at, expires_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7)`,
        )
        .bind(
          pairingId,
          secretHash,
          confirmationCode,
          requesterLabel,
          deviceSummary,
          nowMs,
          expiresAtMs,
        )
        .run();

      return {
        pairingId,
        pairingSecret,
        confirmationCode,
        qrPayload: buildQrPayload(confirmationCode, pairingSecret),
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    } catch (error) {
      if (isUniqueError(error) && attempt < 4) {
        continue;
      }
      throw error;
    }
  }

  throw new AppHttpError(
    503,
    "Could not start device pairing. Please try again.",
  );
}

export async function pollDevicePairingStatus(
  db: D1Database,
  pairingSecret: string,
): Promise<{
  status: "pending" | "approved" | "rejected" | "consumed" | "expired";
  confirmationCode: string;
  expiresAt: string;
}> {
  const secretHash = await hashPairingSecret(pairingSecret);
  const nowMs = Date.now();
  const row = await db
    .prepare(
      `SELECT id, confirmation_code, status, expires_at
       FROM device_pairings
       WHERE secret_hash = ?1
       LIMIT 1`,
    )
    .bind(secretHash)
    .first<{
      id: string;
      confirmation_code: string;
      status: "pending" | "approved" | "rejected" | "consumed" | "expired";
      expires_at: number;
    }>();

  if (!row) {
    throw new AppHttpError(404, "Pairing request not found or expired.");
  }

  let status = row.status;
  if (
    (status === "pending" || status === "approved") &&
    Number(row.expires_at) <= nowMs
  ) {
    status = "expired";
    await db
      .prepare(
        `UPDATE device_pairings SET status = 'expired'
         WHERE id = ?1 AND status IN ('pending', 'approved')`,
      )
      .bind(row.id)
      .run()
      .catch(() => {});
  }

  return {
    status,
    confirmationCode: row.confirmation_code,
    expiresAt: new Date(Number(row.expires_at)).toISOString(),
  };
}

export async function inspectDevicePairing(
  db: D1Database,
  _session: AuthenticatedSpaceSession,
  input: InspectPairingInput,
): Promise<{
  pairingId: string;
  confirmationCode: string;
  requesterLabel: string;
  requesterDeviceSummary: string;
  status: "pending" | "approved" | "rejected" | "consumed" | "expired";
  expiresAt: string;
}> {
  const nowMs = Date.now();
  let row: {
    id: string;
    confirmation_code: string;
    requester_label: string;
    requester_device_summary: string;
    status: "pending" | "approved" | "rejected" | "consumed" | "expired";
    expires_at: number;
  } | null = null;

  if (input.qrPayload) {
    const parsed = parseQrPayload(input.qrPayload);
    if (!parsed) {
      throw new AppHttpError(400, "Invalid pairing QR code format.");
    }
    const secretHash = await hashPairingSecret(parsed.pairingSecret);
    row = await db
      .prepare(
        `SELECT id, confirmation_code, requester_label, requester_device_summary, status, expires_at
         FROM device_pairings
         WHERE secret_hash = ?1 AND confirmation_code = ?2
         LIMIT 1`,
      )
      .bind(secretHash, parsed.confirmationCode)
      .first();
  } else if (input.confirmationCode) {
    const code = normalizePairingConfirmationCode(input.confirmationCode);
    if (!code) {
      throw new AppHttpError(400, "Enter a valid 6-character pairing code.");
    }
    row = await db
      .prepare(
        `SELECT id, confirmation_code, requester_label, requester_device_summary, status, expires_at
         FROM device_pairings
         WHERE confirmation_code = ?1 AND status IN ('pending', 'approved')
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .bind(code)
      .first();
  }

  if (!row) {
    throw new AppHttpError(404, "No active pairing request matches that code.");
  }

  let status = row.status;
  if (
    (status === "pending" || status === "approved") &&
    Number(row.expires_at) <= nowMs
  ) {
    status = "expired";
    await db
      .prepare(
        `UPDATE device_pairings SET status = 'expired'
         WHERE id = ?1 AND status IN ('pending', 'approved')`,
      )
      .bind(row.id)
      .run()
      .catch(() => {});
  }

  if (status !== "pending") {
    throw new AppHttpError(
      status === "expired" ? 410 : 409,
      status === "expired"
        ? "This pairing request has expired. Start a new one on the other device."
        : "This pairing request is no longer pending approval.",
    );
  }

  return {
    pairingId: row.id,
    confirmationCode: row.confirmation_code,
    requesterLabel: row.requester_label,
    requesterDeviceSummary: row.requester_device_summary,
    status,
    expiresAt: new Date(Number(row.expires_at)).toISOString(),
  };
}

export async function decideDevicePairing(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: DecidePairingInput,
): Promise<{ status: "approved" | "rejected"; pairingId: string }> {
  const code = normalizePairingConfirmationCode(input.confirmationCode);
  if (!code) {
    throw new AppHttpError(400, "Invalid pairing confirmation code.");
  }
  const nowMs = Date.now();

  if (input.decision === "approve") {
    const res = await db
      .prepare(
        `UPDATE device_pairings
         SET status = 'approved',
             approved_space_id = ?3,
             approved_by_device_id = ?4,
             approved_at = ?5
         WHERE id = ?1
           AND confirmation_code = ?2
           AND status = 'pending'
           AND expires_at > ?5
           AND EXISTS (
             SELECT 1
             FROM creator_devices approver
             INNER JOIN creator_spaces approved_space
               ON approved_space.id = approver.space_id
             INNER JOIN creator_device_sessions approver_session
               ON approver_session.device_id = approver.id
              AND approver_session.space_id = approved_space.id
             WHERE approver.id = ?4
               AND approver.space_id = ?3
               AND approver.status = 'active'
               AND approver.revoked_at IS NULL
               AND approved_space.status = 'active'
               AND approver_session.id = ?6
               AND approver_session.revoked_at IS NULL
               AND approver_session.expires_at > ?5
           )`,
      )
      .bind(
        input.pairingId,
        code,
        session.spaceId,
        session.deviceId,
        nowMs,
        session.sessionId,
      )
      .run();

    if (Number(res.meta.changes ?? 0) === 0) {
      throw new AppHttpError(
        409,
        "This pairing request has expired, changed status, or does not match the confirmation code.",
      );
    }
    return { status: "approved", pairingId: input.pairingId };
  }

  const res = await db
    .prepare(
      `UPDATE device_pairings
       SET status = 'rejected',
           rejected_at = ?3
       WHERE id = ?1
         AND confirmation_code = ?2
         AND status = 'pending'
         AND expires_at > ?3
         AND EXISTS (
           SELECT 1
           FROM creator_devices approver
           INNER JOIN creator_spaces approved_space
             ON approved_space.id = approver.space_id
           INNER JOIN creator_device_sessions approver_session
             ON approver_session.device_id = approver.id
            AND approver_session.space_id = approved_space.id
           WHERE approver.id = ?4
             AND approver.space_id = ?5
             AND approver.status = 'active'
             AND approver.revoked_at IS NULL
             AND approved_space.status = 'active'
             AND approver_session.id = ?6
             AND approver_session.revoked_at IS NULL
             AND approver_session.expires_at > ?3
         )`,
    )
    .bind(
      input.pairingId,
      code,
      nowMs,
      session.deviceId,
      session.spaceId,
      session.sessionId,
    )
    .run();

  if (Number(res.meta.changes ?? 0) === 0) {
    throw new AppHttpError(
      409,
      "This pairing request has expired, changed status, or does not match the confirmation code.",
    );
  }
  return { status: "rejected", pairingId: input.pairingId };
}

export async function completeDevicePairing(
  db: D1Database,
  pairingSecret: string,
  existingSpaceToken: string | undefined,
): Promise<{
  space: CreatorSpaceSummaryDto;
  sessionToken?: string;
  sessionExpiresAt?: Date;
  idempotentReplay: boolean;
}> {
  const secretHash = await hashPairingSecret(pairingSecret);
  const nowMs = Date.now();

  const row = await db
    .prepare(
      `SELECT
         id, requester_label, requester_device_summary, status,
         approved_space_id, approved_by_device_id, issued_device_id, issued_session_id,
         expires_at
       FROM device_pairings
       WHERE secret_hash = ?1
       LIMIT 1`,
    )
    .bind(secretHash)
    .first<{
      id: string;
      requester_label: string;
      requester_device_summary: string;
      status: "pending" | "approved" | "rejected" | "consumed" | "expired";
      approved_space_id: string | null;
      approved_by_device_id: string | null;
      issued_device_id: string | null;
      issued_session_id: string | null;
      expires_at: number;
    }>();

  if (!row) {
    throw new AppHttpError(404, "Pairing request not found.");
  }

  // Safe idempotent retry only for the legitimate device already holding the issued session cookie.
  if (row.status === "consumed") {
    if (existingSpaceToken && row.issued_session_id) {
      const existingSession = await resolveSpaceSession(
        db,
        existingSpaceToken,
        nowMs,
      );
      if (
        existingSession &&
        existingSession.sessionId === row.issued_session_id
      ) {
        return {
          space: await getCreatorSpaceSummary(db, existingSession),
          idempotentReplay: true,
        };
      }
    }
    throw new AppHttpError(409, "This pairing request has already been used.");
  }

  if (row.status === "rejected") {
    throw new AppHttpError(
      403,
      "This pairing request was declined by the authorized device.",
    );
  }

  if (row.status === "expired" || Number(row.expires_at) <= nowMs) {
    if (row.status === "pending" || row.status === "approved") {
      await db
        .prepare(
          `UPDATE device_pairings SET status = 'expired'
           WHERE id = ?1 AND status IN ('pending', 'approved')`,
        )
        .bind(row.id)
        .run()
        .catch(() => {});
    }
    throw new AppHttpError(
      410,
      "This pairing request expired. Start a new linking request.",
    );
  }

  if (row.status === "pending" || !row.approved_space_id) {
    throw new AppHttpError(
      409,
      "Waiting for explicit approval on your already-linked device.",
    );
  }

  // Verify the approving Space is still active.
  const spaceRow = await db
    .prepare(
      `SELECT id FROM creator_spaces WHERE id = ?1 AND status = 'active' LIMIT 1`,
    )
    .bind(row.approved_space_id)
    .first<{ id: string }>();

  if (!spaceRow) {
    throw new AppHttpError(403, "That Creator Space is no longer active.");
  }

  const deviceId = generateUuid();
  const sessionId = generateUuid();
  const sessionToken = generateOpaqueToken();
  const tokenHash = await hashToken(sessionToken);
  const expiresAtMs = nowMs + SPACE_SESSION_TTL_MS;

  try {
    const [, , updateRes] = await db.batch([
      db
        .prepare(
          `INSERT INTO creator_devices (
            id, space_id, label, device_summary, status, created_at, last_seen_at, revoked_at, revoked_reason
          ) VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, NULL, NULL)`,
        )
        .bind(
          deviceId,
          row.approved_space_id,
          row.requester_label,
          row.requester_device_summary,
          nowMs,
        ),
      db
        .prepare(
          `INSERT INTO creator_device_sessions (
            id, device_id, space_id, token_hash, created_at, expires_at, last_seen_at, revoked_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, NULL)`,
        )
        .bind(
          sessionId,
          deviceId,
          row.approved_space_id,
          tokenHash,
          nowMs,
          expiresAtMs,
        ),
      db
        .prepare(
          `UPDATE device_pairings
           SET status = 'consumed',
               issued_device_id = ?2,
               issued_session_id = ?3,
               consumed_at = ?4
           WHERE id = ?1
             AND status = 'approved'
             AND expires_at > ?4
             AND EXISTS (
               SELECT 1
               FROM creator_devices approver
               INNER JOIN creator_spaces approved_space
                 ON approved_space.id = approver.space_id
               INNER JOIN creator_device_sessions approver_session
                 ON approver_session.device_id = approver.id
                AND approver_session.space_id = approved_space.id
               WHERE approver.id = device_pairings.approved_by_device_id
                 AND approver.space_id = device_pairings.approved_space_id
                 AND approver.status = 'active'
                 AND approver.revoked_at IS NULL
                 AND approved_space.status = 'active'
                 AND approver_session.revoked_at IS NULL
                 AND approver_session.expires_at > ?4
             )`,
        )
        .bind(row.id, deviceId, sessionId, nowMs),
    ]);

    if (Number(updateRes?.meta.changes ?? 0) === 0) {
      // Concurrent replay beat us; clean up the unattached device we inserted and reject cleanly.
      await db
        .prepare(`DELETE FROM creator_devices WHERE id = ?1`)
        .bind(deviceId)
        .run()
        .catch(() => {});
      throw new AppHttpError(
        409,
        "This pairing request has already been used.",
      );
    }
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    throw new AppHttpError(
      409,
      "Could not complete pairing because its state changed. Start a new request.",
    );
  }

  const session: AuthenticatedSpaceSession = {
    sessionId,
    deviceId,
    spaceId: row.approved_space_id,
    deviceLabel: row.requester_label,
    deviceSummary: row.requester_device_summary,
    deviceCreatedAt: nowMs,
    deviceLastSeenAt: nowMs,
    sessionExpiresAt: expiresAtMs,
  };

  return {
    space: await getCreatorSpaceSummary(db, session),
    sessionToken,
    sessionExpiresAt: new Date(expiresAtMs),
    idempotentReplay: false,
  };
}

export async function rotateSpaceRecoveryKey(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<{ recoveryKey: string; keyVersion: number }> {
  const nowMs = Date.now();
  const maxRow = await db
    .prepare(
      `SELECT COALESCE(MAX(key_version), 0) AS max_version
       FROM creator_space_recovery
       WHERE space_id = ?1`,
    )
    .bind(session.spaceId)
    .first<{ max_version: number }>();

  const nextVersion = Number(maxRow?.max_version ?? 0) + 1;
  const { recoveryKey, keyId, secret } = generateSpaceRecoveryKey();
  const keyLookupHash = await hashSpaceRecoveryKeyId(keyId);
  const verifierHash = await hashSpaceRecoverySecret(secret);
  const newRowId = generateUuid();

  await db.batch([
    db
      .prepare(
        `UPDATE creator_space_recovery
         SET status = 'rotated', rotated_at = ?2
         WHERE space_id = ?1 AND status = 'active'`,
      )
      .bind(session.spaceId, nowMs),
    db
      .prepare(
        `INSERT INTO creator_space_recovery (
          id, space_id, key_version, key_lookup_hash, verifier_hash,
          status, failed_attempts, locked_until, created_at, rotated_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, 'active', 0, NULL, ?6, NULL)`,
      )
      .bind(
        newRowId,
        session.spaceId,
        nextVersion,
        keyLookupHash,
        verifierHash,
        nowMs,
      ),
    db
      .prepare(`UPDATE creator_spaces SET updated_at = ?2 WHERE id = ?1`)
      .bind(session.spaceId, nowMs),
  ]);

  return { recoveryKey, keyVersion: nextVersion };
}

async function recordFailedSpaceRecoveryAttempt(
  db: D1Database,
  recoveryRowId: string,
  nowMs: number,
): Promise<{ locked: boolean }> {
  const lockUntilMs = nowMs + SPACE_RECOVERY_LOCKOUT_MS;
  const row = await db
    .prepare(
      `UPDATE creator_space_recovery
       SET
         failed_attempts = CASE
           WHEN locked_until IS NOT NULL AND locked_until <= ?2 THEN 1
           ELSE failed_attempts + 1
         END,
         locked_until = CASE
           WHEN (CASE
             WHEN locked_until IS NOT NULL AND locked_until <= ?2 THEN 1
             ELSE failed_attempts + 1
           END) >= ?3 THEN ?4
           ELSE NULL
         END
       WHERE id = ?1
         AND status = 'active'
         AND (locked_until IS NULL OR locked_until <= ?2)
       RETURNING failed_attempts, locked_until`,
    )
    .bind(recoveryRowId, nowMs, MAX_SPACE_RECOVERY_FAILURES, lockUntilMs)
    .first<{ failed_attempts: number; locked_until: number | null }>();

  if (!row) {
    return { locked: true };
  }
  return {
    locked: row.locked_until !== null && Number(row.locked_until) > nowMs,
  };
}

export async function recoverCreatorSpace(
  db: D1Database,
  input: SpaceRecoverInput,
  userAgent: string | null,
): Promise<{
  space: CreatorSpaceSummaryDto;
  sessionToken: string;
  sessionExpiresAt: Date;
}> {
  const parsed = parseSpaceRecoveryKey(input.recoveryKey);
  if (!parsed) {
    throw new AppHttpError(401, "Invalid recovery key.");
  }

  const nowMs = Date.now();
  const keyLookupHash = await hashSpaceRecoveryKeyId(parsed.keyId);
  const recoveryRow = await db
    .prepare(
      `SELECT r.id, r.space_id, r.verifier_hash, r.locked_until
       FROM creator_space_recovery r
       INNER JOIN creator_spaces sp ON sp.id = r.space_id
       WHERE r.key_lookup_hash = ?1
         AND r.status = 'active'
         AND sp.status = 'active'
       LIMIT 1`,
    )
    .bind(keyLookupHash)
    .first<{
      id: string;
      space_id: string;
      verifier_hash: string;
      locked_until: number | null;
    }>();

  if (!recoveryRow) {
    throw new AppHttpError(401, "Invalid recovery key.");
  }

  if (
    recoveryRow.locked_until !== null &&
    Number(recoveryRow.locked_until) > nowMs
  ) {
    throw new AppHttpError(
      429,
      "Too many invalid recovery attempts. Try again in 15 minutes.",
    );
  }

  const ok = await verifySpaceRecoverySecret(
    parsed.secret,
    recoveryRow.verifier_hash,
  );
  if (!ok) {
    const failure = await recordFailedSpaceRecoveryAttempt(
      db,
      recoveryRow.id,
      nowMs,
    );
    if (failure.locked) {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    throw new AppHttpError(401, "Invalid recovery key.");
  }

  // Atomically reset failure counters only if the key is still active & unlocked.
  const cleared = await db
    .prepare(
      `UPDATE creator_space_recovery
       SET failed_attempts = 0, locked_until = NULL
       WHERE id = ?1
         AND status = 'active'
         AND (locked_until IS NULL OR locked_until <= ?2)
       RETURNING id`,
    )
    .bind(recoveryRow.id, nowMs)
    .first<{ id: string }>();

  if (!cleared) {
    throw new AppHttpError(
      429,
      "Too many invalid recovery attempts. Try again in 15 minutes.",
    );
  }

  // Recovery registers a NEW device without silently revoking existing active devices.
  const deviceSummary = summarizeUserAgent(userAgent);
  const deviceLabel = normalizeDefaultLabel(input.deviceLabel, deviceSummary);
  const deviceId = generateUuid();
  const sessionId = generateUuid();
  const sessionToken = generateOpaqueToken();
  const tokenHash = await hashToken(sessionToken);
  const expiresAtMs = nowMs + SPACE_SESSION_TTL_MS;

  await db.batch([
    db
      .prepare(
        `INSERT INTO creator_devices (
          id, space_id, label, device_summary, status, created_at, last_seen_at, revoked_at, revoked_reason
        ) VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5, NULL, NULL)`,
      )
      .bind(deviceId, recoveryRow.space_id, deviceLabel, deviceSummary, nowMs),
    db
      .prepare(
        `INSERT INTO creator_device_sessions (
          id, device_id, space_id, token_hash, created_at, expires_at, last_seen_at, revoked_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, NULL)`,
      )
      .bind(
        sessionId,
        deviceId,
        recoveryRow.space_id,
        tokenHash,
        nowMs,
        expiresAtMs,
      ),
  ]);

  const session: AuthenticatedSpaceSession = {
    sessionId,
    deviceId,
    spaceId: recoveryRow.space_id,
    deviceLabel,
    deviceSummary,
    deviceCreatedAt: nowMs,
    deviceLastSeenAt: nowMs,
    sessionExpiresAt: expiresAtMs,
  };

  return {
    space: await getCreatorSpaceSummary(db, session),
    sessionToken,
    sessionExpiresAt: new Date(expiresAtMs),
  };
}

export async function listSpaceQuizzes(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<SpaceQuizSummaryDto[]> {
  const { results } = await db
    .prepare(
      `SELECT
         q.id, q.slug, q.title, q.description, q.category, q.creator_name,
         q.cover_key, q.locale, q.is_public, q.is_closed, q.is_locked,
         q.revision, q.submission_count, q.created_at, q.updated_at,
         qso.claim_method, qso.claimed_at,
         (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
         (SELECT CAST(ROUND(AVG(a.percentage)) AS INTEGER) FROM attempts a WHERE a.quiz_id = q.id) AS average_percentage
       FROM quiz_space_ownership qso
       INNER JOIN quizzes q ON q.id = qso.quiz_id
       WHERE qso.space_id = ?1
         AND q.deleted_at IS NULL
         AND q.restore_pending = 0
       ORDER BY q.updated_at DESC, q.created_at DESC`,
    )
    .bind(session.spaceId)
    .all<{
      id: string;
      slug: string;
      title: string;
      description: string;
      category: string;
      creator_name: string;
      cover_key: string | null;
      locale: string;
      is_public: number;
      is_closed: number;
      is_locked: number;
      revision: number;
      submission_count: number;
      created_at: number;
      updated_at: number;
      claim_method: "created" | "legacy_session" | "legacy_recovery_code";
      claimed_at: number;
      question_count: number;
      average_percentage: number | null;
    }>();

  return (results ?? []).map((row) => ({
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    creatorName: row.creator_name,
    coverKey: row.cover_key,
    locale: row.locale,
    isPublic: Boolean(row.is_public),
    isClosed: Boolean(row.is_closed),
    isLocked: Boolean(row.is_locked),
    revision: Number(row.revision),
    questionCount: Number(row.question_count),
    submissionCount: Number(row.submission_count),
    averagePercentage:
      row.average_percentage === null ? null : Number(row.average_percentage),
    claimMethod: row.claim_method,
    claimedAt: new Date(Number(row.claimed_at)).toISOString(),
    createdAt: new Date(Number(row.created_at)).toISOString(),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  }));
}

/**
 * Explicit, single-quiz legacy claim into a Creator Space.
 * Requires either an active legacy fc_creator session scoped to that quiz
 * OR the quiz's own legacy recovery code (with persistent lockout enforcement).
 * Legacy recovery codes and creator_sessions remain intact after claiming.
 */
export async function claimLegacyQuizIntoSpace(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: LegacyQuizClaimInput,
  rawLegacyCreatorToken: string | undefined,
): Promise<{
  status: "claimed" | "already_claimed";
  quizId: string;
  slug: string;
  title: string;
  claimMethod: "created" | "legacy_session" | "legacy_recovery_code";
}> {
  const nowMs = Date.now();
  const quizRow = await db
    .prepare(
      `SELECT id, slug, title, recovery_code_hash, recovery_locked_until
       FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL
       LIMIT 1`,
    )
    .bind(input.slug)
    .first<{
      id: string;
      slug: string;
      title: string;
      recovery_code_hash: string;
      recovery_locked_until: number | null;
    }>();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  // Check existing Space ownership first so already-owned quizzes from another Space fail closed.
  const existingOwner = await db
    .prepare(
      `SELECT space_id, claim_method FROM quiz_space_ownership WHERE quiz_id = ?1 LIMIT 1`,
    )
    .bind(quizRow.id)
    .first<{
      space_id: string;
      claim_method: "created" | "legacy_session" | "legacy_recovery_code";
    }>();

  if (existingOwner) {
    if (existingOwner.space_id === session.spaceId) {
      return {
        status: "already_claimed",
        quizId: quizRow.id,
        slug: quizRow.slug,
        title: quizRow.title,
        claimMethod: existingOwner.claim_method,
      };
    }
    throw new AppHttpError(
      409,
      "This quiz is already linked to another Creator Space.",
    );
  }

  let claimMethod: "legacy_session" | "legacy_recovery_code" | null = null;

  if (rawLegacyCreatorToken && rawLegacyCreatorToken.length >= 16) {
    const tokenHash = await hashToken(rawLegacyCreatorToken);
    const legacySession = await db
      .prepare(
        `SELECT id FROM creator_sessions
         WHERE quiz_id = ?1 AND token_hash = ?2 AND revoked_at IS NULL AND expires_at > ?3
         LIMIT 1`,
      )
      .bind(quizRow.id, tokenHash, nowMs)
      .first<{ id: string }>();
    if (legacySession) {
      claimMethod = "legacy_session";
    }
  }

  if (!claimMethod) {
    if (!input.recoveryCode) {
      throw new AppHttpError(
        401,
        "Provide this quiz's recovery code (or open it from a browser with an active creator session for that quiz) to claim it.",
      );
    }
    if (
      quizRow.recovery_locked_until !== null &&
      Number(quizRow.recovery_locked_until) > nowMs
    ) {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    const ok = await verifyRecoveryCode(
      input.recoveryCode,
      quizRow.recovery_code_hash,
    );
    if (!ok) {
      const lockUntilMs = nowMs + SPACE_RECOVERY_LOCKOUT_MS;
      await db
        .prepare(
          `UPDATE quizzes
           SET
             recovery_failed_attempts = CASE
               WHEN recovery_locked_until IS NOT NULL AND recovery_locked_until <= ?2 THEN 1
               ELSE recovery_failed_attempts + 1
             END,
             recovery_locked_until = CASE
               WHEN (CASE
                 WHEN recovery_locked_until IS NOT NULL AND recovery_locked_until <= ?2 THEN 1
                 ELSE recovery_failed_attempts + 1
               END) >= ?3 THEN ?4
               ELSE NULL
             END,
             updated_at = ?2
           WHERE id = ?1
             AND (recovery_locked_until IS NULL OR recovery_locked_until <= ?2)`,
        )
        .bind(quizRow.id, nowMs, MAX_SPACE_RECOVERY_FAILURES, lockUntilMs)
        .run();
      throw new AppHttpError(401, "Invalid recovery code for this quiz.");
    }
    claimMethod = "legacy_recovery_code";
  }

  try {
    await db
      .prepare(
        `INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at)
         VALUES (?1, ?2, ?3, ?4)`,
      )
      .bind(quizRow.id, session.spaceId, claimMethod, nowMs)
      .run();
  } catch (error) {
    if (isUniqueError(error)) {
      const raceOwner = await db
        .prepare(
          `SELECT space_id, claim_method FROM quiz_space_ownership WHERE quiz_id = ?1 LIMIT 1`,
        )
        .bind(quizRow.id)
        .first<{
          space_id: string;
          claim_method: "created" | "legacy_session" | "legacy_recovery_code";
        }>();
      if (raceOwner && raceOwner.space_id === session.spaceId) {
        return {
          status: "already_claimed",
          quizId: quizRow.id,
          slug: quizRow.slug,
          title: quizRow.title,
          claimMethod: raceOwner.claim_method,
        };
      }
      throw new AppHttpError(
        409,
        "This quiz is already linked to another Creator Space.",
      );
    }
    throw error;
  }

  return {
    status: "claimed",
    quizId: quizRow.id,
    slug: quizRow.slug,
    title: quizRow.title,
    claimMethod,
  };
}

export interface LocalImportSummaryDto {
  imported: number;
  skipped: number;
  rejected: number;
  details: Array<{
    dedupKey: string;
    recordType: string;
    outcome: "imported" | "skipped" | "rejected";
    reason: string;
  }>;
}

/**
 * Validates, deduplicates, and idempotently imports user-selected browser-local records.
 * Personal participant attempt history is strictly rejected from creator-side imports.
 * Never overwrites newer server-side Space preferences.
 */
export async function importLocalDataIntoSpace(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: LocalImportInput,
): Promise<LocalImportSummaryDto> {
  const nowMs = Date.now();
  let imported = 0;
  let skipped = 0;
  let rejected = 0;
  const details: LocalImportSummaryDto["details"] = [];

  for (const item of input.items) {
    if (item.recordType === "participant_attempt") {
      rejected += 1;
      details.push({
        dedupKey: item.dedupKey,
        recordType: item.recordType,
        outcome: "rejected",
        reason:
          "Personal participant attempt history stays separate from creator-side records.",
      });
      continue;
    }

    const existingImport = await db
      .prepare(
        `SELECT id FROM creator_local_imports
         WHERE space_id = ?1 AND dedup_key = ?2
         LIMIT 1`,
      )
      .bind(session.spaceId, item.dedupKey)
      .first<{ id: string }>();

    if (existingImport) {
      skipped += 1;
      details.push({
        dedupKey: item.dedupKey,
        recordType: item.recordType,
        outcome: "skipped",
        reason: "Already imported earlier (idempotent skip).",
      });
      continue;
    }

    const sourceUpdatedMs = item.updatedAt ? Date.parse(item.updatedAt) : null;

    if (item.recordType === "creator_preference") {
      const rawName = item.payload["defaultCreatorName"];
      const rawLocale = item.payload["locale"];
      const rawPublic = item.payload["defaultIsPublic"];
      const validName =
        typeof rawName === "string" &&
        rawName.trim().length > 0 &&
        rawName.trim().length <= 32 &&
        isAcceptableNickname(rawName.trim())
          ? rawName.trim()
          : null;
      const validLocale =
        rawLocale === "en" || rawLocale === "hi" ? rawLocale : null;
      const validPublic =
        typeof rawPublic === "boolean" ? (rawPublic ? 1 : 0) : null;

      if (validName === null && validLocale === null && validPublic === null) {
        rejected += 1;
        details.push({
          dedupKey: item.dedupKey,
          recordType: item.recordType,
          outcome: "rejected",
          reason: "No valid creator preference fields were provided.",
        });
        continue;
      }

      const spaceRow = await db
        .prepare(
          `SELECT default_creator_name, locale, default_is_public, updated_at, revision
           FROM creator_spaces WHERE id = ?1 LIMIT 1`,
        )
        .bind(session.spaceId)
        .first<{
          default_creator_name: string | null;
          locale: "en" | "hi";
          default_is_public: number;
          updated_at: number;
          revision: number;
        }>();

      const localIsOlder =
        spaceRow &&
        sourceUpdatedMs !== null &&
        Number.isFinite(sourceUpdatedMs) &&
        sourceUpdatedMs < Number(spaceRow.updated_at);

      if (
        localIsOlder ||
        (spaceRow?.default_creator_name &&
          validName &&
          validLocale === null &&
          validPublic === null)
      ) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO creator_local_imports (
              id, space_id, dedup_key, record_type, source_key, source_updated_at, status, imported_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'skipped', ?7)`,
          )
          .bind(
            generateUuid(),
            session.spaceId,
            item.dedupKey,
            item.recordType,
            input.sourceKey,
            sourceUpdatedMs,
            nowMs,
          )
          .run();
        skipped += 1;
        details.push({
          dedupKey: item.dedupKey,
          recordType: item.recordType,
          outcome: "skipped",
          reason: "Kept newer or existing server preference.",
        });
        continue;
      }

      if (!spaceRow) {
        throw new AppHttpError(404, "Creator Space not found.");
      }

      const ledgerId = generateUuid();
      const expectedRevision = Number(spaceRow.revision);
      const expectedName = validName ?? spaceRow.default_creator_name;
      const expectedLocale = validLocale ?? spaceRow.locale;
      const expectedPublic = validPublic ?? Number(spaceRow.default_is_public);
      const updates: string[] = ["revision = revision + 1", "updated_at = ?1"];
      const params: unknown[] = [nowMs];
      let p = 2;
      if (validName !== null) {
        updates.push(`default_creator_name = ?${p++}`);
        params.push(validName);
      }
      if (validLocale !== null) {
        updates.push(`locale = ?${p++}`);
        params.push(validLocale);
      }
      if (validPublic !== null) {
        updates.push(`default_is_public = ?${p++}`);
        params.push(validPublic);
      }
      const spacePlaceholder = `?${p++}`;
      const revisionPlaceholder = `?${p++}`;
      const ledgerPlaceholder = `?${p++}`;
      params.push(session.spaceId, expectedRevision, ledgerId);

      // The unique ledger insert happens first in the same D1 transaction.
      // Only the request that inserted this exact ledger row may update preferences.
      const results = await db.batch([
        db
          .prepare(
            `INSERT OR IGNORE INTO creator_local_imports (
              id, space_id, dedup_key, record_type, source_key, source_updated_at, status, imported_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'imported', ?7)`,
          )
          .bind(
            ledgerId,
            session.spaceId,
            item.dedupKey,
            item.recordType,
            input.sourceKey,
            sourceUpdatedMs,
            nowMs,
          ),
        db
          .prepare(
            `UPDATE creator_spaces
             SET ${updates.join(", ")}
             WHERE id = ${spacePlaceholder}
               AND revision = ${revisionPlaceholder}
               AND EXISTS (
                 SELECT 1 FROM creator_local_imports
                 WHERE id = ${ledgerPlaceholder} AND space_id = ${spacePlaceholder}
               )`,
          )
          .bind(...params),
        db
          .prepare(
            `UPDATE creator_local_imports
             SET status = 'skipped'
             WHERE id = ?1 AND status = 'imported'
               AND NOT EXISTS (
                 SELECT 1 FROM creator_spaces
                 WHERE id = ?2
                   AND default_creator_name IS ?3
                   AND locale = ?4
                   AND default_is_public = ?5
               )`,
          )
          .bind(
            ledgerId,
            session.spaceId,
            expectedName,
            expectedLocale,
            expectedPublic,
          ),
      ]);

      const ledgerInserted = Number(results[0]?.meta.changes ?? 0);
      const preferenceUpdated = Number(results[1]?.meta.changes ?? 0);
      if (ledgerInserted === 0) {
        skipped += 1;
        details.push({
          dedupKey: item.dedupKey,
          recordType: item.recordType,
          outcome: "skipped",
          reason: "Already imported earlier (idempotent skip).",
        });
      } else if (preferenceUpdated === 0) {
        skipped += 1;
        details.push({
          dedupKey: item.dedupKey,
          recordType: item.recordType,
          outcome: "skipped",
          reason: "Kept the newer server preference after a concurrent update.",
        });
      } else {
        imported += 1;
        details.push({
          dedupKey: item.dedupKey,
          recordType: item.recordType,
          outcome: "imported",
          reason: "Creator preference imported into your Space.",
        });
      }
      continue;
    }

    if (item.recordType === "legacy_quiz_claim_ref") {
      // Unverified browser-local quiz objects cannot claim or overwrite server quizzes directly.
      // We record a reference note only and direct the user to explicit per-quiz proof-based claiming.
      rejected += 1;
      details.push({
        dedupKey: item.dedupKey,
        recordType: item.recordType,
        outcome: "rejected",
        reason:
          "Browser-local quiz records cannot auto-claim server quizzes. Use the Claim Legacy Quiz form with proof of ownership.",
      });
    }
  }

  return { imported, skipped, rejected, details };
}

/**
 * Bounded retention cleanup for expired device pairing challenges.
 */
export async function purgeExpiredDevicePairings(
  db: D1Database,
  nowMs = Date.now(),
): Promise<number> {
  const cutoffMs = nowMs - PAIRING_EXPIRED_RETENTION_MS;
  const res = await db
    .prepare(
      `DELETE FROM device_pairings
       WHERE id IN (
         SELECT id FROM device_pairings
         WHERE expires_at <= ?1
         ORDER BY expires_at ASC
         LIMIT ?2
       )`,
    )
    .bind(cutoffMs, PAIRING_CLEANUP_BATCH_SIZE)
    .run();
  return Number(res.meta.changes ?? 0);
}

/**
 * Bounded retention cleanup for expired or long-revoked device sessions.
 */
export async function purgeExpiredOrRevokedSpaceSessions(
  db: D1Database,
  nowMs = Date.now(),
): Promise<number> {
  const revokedCutoffMs = nowMs - SPACE_SESSION_REVOKED_RETENTION_MS;
  const res = await db
    .prepare(
      `DELETE FROM creator_device_sessions
       WHERE id IN (
         SELECT id FROM creator_device_sessions
         WHERE expires_at <= ?1
            OR (revoked_at IS NOT NULL AND revoked_at <= ?2)
         ORDER BY COALESCE(revoked_at, expires_at) ASC
         LIMIT ?3
       )`,
    )
    .bind(nowMs, revokedCutoffMs, SPACE_SESSION_CLEANUP_BATCH_SIZE)
    .run();
  return Number(res.meta.changes ?? 0);
}
