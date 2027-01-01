import {
  SESSION_TTL_MS,
  generateGuestName,
  generateOpaqueToken,
  generateRecoveryCode,
  generateSlug,
  generateUuid,
  hashRecoveryCode,
  hashToken,
  verifyRecoveryCode,
} from "./crypto.ts";
import { resolveSpaceSession } from "./creatorSpaceService.ts";
import { AppHttpError } from "./http.ts";
import type {
  CreateQuizInput,
  SubmitAttemptInput,
  UpdateQuizInput,
} from "../shared/validation.ts";

const MAX_RECOVERY_FAILURES = 5;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_DURATION_SECONDS = 36000; // 10 hours ceiling
export const DELETED_QUIZ_RECOVERY_MS = 30 * 24 * 60 * 60 * 1000;
const DELETED_QUIZ_PURGE_BATCH_SIZE = 100;
const CREATOR_PARTICIPANT_PAGE_SIZE = 25;

export interface PublicQuizQuestionDto {
  id: string;
  position: number;
  prompt: string;
  options: string[];
}

export interface PublicQuizSummaryDto {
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
  questionCount: number;
  submissionCount: number;
  createdAt: string;
}

export interface PublicQuizDto extends Omit<
  PublicQuizSummaryDto,
  "questionCount"
> {
  questions: PublicQuizQuestionDto[];
  alreadySubmitted: boolean;
}

export interface CreatorQuizSummaryDto extends PublicQuizSummaryDto {
  averagePercentage: number | null;
  updatedAt: string;
  revision?: number;
  spaceOwned?: boolean;
}

export interface LeaderboardEntryDto {
  rank: number;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  completedAt: string;
}

export interface AttemptBreakdownItemDto {
  questionId: string;
  prompt: string;
  options: string[];
  selectedOptionIndex: number;
  correctOptionIndex: number;
  isCorrect: boolean;
  note: string | null;
}

export interface AttemptResultDto {
  attemptId: string;
  quizSlug: string;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  completedAt: string;
  breakdown: AttemptBreakdownItemDto[];
}

export interface CreatorQuizDto {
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
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
  questions: Array<{
    id: string;
    position: number;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note: string | null;
  }>;
}

export interface CreatorParticipantDto {
  attemptId: string;
  playerName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  durationSeconds: number;
  completedAt: string;
  answers: Array<{
    questionId: string;
    prompt: string;
    options: string[];
    selectedOptionIndex: number;
    correctOptionIndex: number;
    isCorrect: boolean;
  }>;
}

export interface CreatorDashboardDto {
  quiz: CreatorQuizDto;
  stats: {
    totalSubmissions: number;
    averagePercentage: number | null;
    highestScore: number | null;
    fastestDurationSeconds: number | null;
  };
  leaderboard: LeaderboardEntryDto[];
  participants: CreatorParticipantDto[];
  participantPagination: {
    page: number;
    pageSize: number;
    totalParticipants: number;
    totalPages: number;
  };
}

interface RawQuizRow {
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
  recovery_code_hash: string;
  recovery_failed_attempts: number;
  recovery_locked_until: number | null;
  is_locked: number;
  submission_count: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface RawQuestionRow {
  id: string;
  quiz_id: string;
  position: number;
  prompt: string;
  options: string;
  correct_option_index: number;
  note: string | null;
}

interface RawAttemptRankingRow {
  player_name: string;
  score: number;
  total_questions: number;
  percentage: number;
  duration_seconds: number;
  completed_at: number;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error ?? "");
}

function isUniqueConstraintError(error: unknown, columnHint?: string): boolean {
  const msg = errorMessage(error);
  if (!/UNIQUE constraint failed/i.test(msg)) return false;
  if (!columnHint) return true;
  return msg.toLowerCase().includes(columnHint.toLowerCase());
}

function parseOptions(raw: string): string[] {
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("Stored question options are not a valid array.");
  }
  return parsed.map((item) => String(item));
}

function defaultCoverForCategory(
  category: string,
): "hero" | "weekend" | "music" | "food" {
  switch (category) {
    case "Habits":
      return "weekend";
    case "Music":
      return "music";
    case "Food":
      return "food";
    default:
      return "hero";
  }
}

function resolveSessionToken(existingRawToken: string | undefined): string {
  if (
    typeof existingRawToken === "string" &&
    existingRawToken.length >= 24 &&
    existingRawToken.length <= 128
  ) {
    return existingRawToken;
  }
  return generateOpaqueToken();
}

function mapRankings(rows: RawAttemptRankingRow[]): LeaderboardEntryDto[] {
  return rows.map((row, idx) => ({
    rank: idx + 1,
    playerName: row.player_name,
    score: Number(row.score),
    totalQuestions: Number(row.total_questions),
    percentage: Number(row.percentage),
    durationSeconds: Number(row.duration_seconds),
    completedAt: new Date(Number(row.completed_at)).toISOString(),
  }));
}

async function upsertCreatorSessionStatement(
  db: D1Database,
  quizId: string,
  tokenHash: string,
  expiresAtMs: number,
  nowMs: number,
): Promise<D1PreparedStatement> {
  return db
    .prepare(
      `INSERT INTO creator_sessions (id, quiz_id, token_hash, expires_at, revoked_at, created_at)
       VALUES (?1, ?2, ?3, ?4, NULL, ?5)
       ON CONFLICT(token_hash, quiz_id) DO UPDATE SET
         expires_at = excluded.expires_at,
         revoked_at = NULL`,
    )
    .bind(generateUuid(), quizId, tokenHash, expiresAtMs, nowMs);
}

/**
 * Atomically records a failed recovery-code attempt in SQLite and locks for 15 minutes
 * after 5 consecutive failures. Safe under concurrent brute-force requests.
 */
async function recordFailedRecoveryAttempt(
  db: D1Database,
  quizId: string,
  nowMs: number,
): Promise<{ locked: boolean }> {
  const lockUntilMs = nowMs + RECOVERY_LOCKOUT_MS;
  const row = await db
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
         AND (recovery_locked_until IS NULL OR recovery_locked_until <= ?2)
       RETURNING recovery_failed_attempts, recovery_locked_until`,
    )
    .bind(quizId, nowMs, MAX_RECOVERY_FAILURES, lockUntilMs)
    .first<{
      recovery_failed_attempts: number;
      recovery_locked_until: number | null;
    }>();

  if (!row) {
    // Another concurrent request already set recovery_locked_until > nowMs.
    return { locked: true };
  }
  return {
    locked:
      row.recovery_locked_until !== null && row.recovery_locked_until > nowMs,
  };
}

export async function verifyDatabaseHealth(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS ok").first<{ ok: number }>();
  return Number(row?.ok) === 1;
}

export async function createQuizInDb(
  db: D1Database,
  input: CreateQuizInput,
  existingCreatorToken?: string,
  creatorSpaceId?: string,
): Promise<{
  quiz: PublicQuizSummaryDto & { revision: number; spaceOwned: boolean };
  recoveryCode: string;
  creatorSessionToken: string;
  creatorSessionExpiresAt: Date;
}> {
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = await hashRecoveryCode(recoveryCode);
  const creatorSessionToken = resolveSessionToken(existingCreatorToken);
  const tokenHash = await hashToken(creatorSessionToken);
  const nowMs = Date.now();
  const expiresAtMs = nowMs + SESSION_TTL_MS;
  const expiresAt = new Date(expiresAtMs);
  const description =
    input.description?.trim() ||
    `A ${input.questions.length}-question ${input.category.toLowerCase()} quiz created by ${input.creatorName}.`;
  const coverKey = input.coverKey ?? defaultCoverForCategory(input.category);
  const isPublic = input.isPublic ? 1 : 0;
  const locale = input.locale ?? "en";

  let slug = generateSlug();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const quizId = generateUuid();
    try {
      const statements: D1PreparedStatement[] = [
        db
          .prepare(
            `INSERT INTO quizzes (
              id, slug, title, description, category, creator_name, cover_key, locale,
              is_public, is_closed, recovery_code_hash, recovery_failed_attempts,
              recovery_locked_until, is_locked, submission_count, created_at, updated_at, deleted_at
            ) VALUES (
              ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
              ?9, 0, ?10, 0,
              NULL, 0, 0, ?11, ?11, NULL
            )`,
          )
          .bind(
            quizId,
            slug,
            input.title,
            description,
            input.category,
            input.creatorName,
            coverKey,
            locale,
            isPublic,
            recoveryCodeHash,
            nowMs,
          ),
        ...input.questions.map((q, index) =>
          db
            .prepare(
              `INSERT INTO quiz_questions (
                id, quiz_id, position, prompt, options, correct_option_index, note
              ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
            )
            .bind(
              generateUuid(),
              quizId,
              index,
              q.prompt,
              JSON.stringify(q.options),
              q.correctOptionIndex,
              q.note?.trim() || null,
            ),
        ),
        await upsertCreatorSessionStatement(
          db,
          quizId,
          tokenHash,
          expiresAtMs,
          nowMs,
        ),
        ...(creatorSpaceId
          ? [
              db
                .prepare(
                  `INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at)
                   VALUES (?1, ?2, 'created', ?3)`,
                )
                .bind(quizId, creatorSpaceId, nowMs),
            ]
          : []),
      ];

      await db.batch(statements);

      return {
        quiz: {
          id: quizId,
          slug,
          title: input.title,
          description,
          category: input.category,
          creatorName: input.creatorName,
          coverKey,
          locale,
          isPublic: Boolean(isPublic),
          isClosed: false,
          isLocked: false,
          questionCount: input.questions.length,
          submissionCount: 0,
          createdAt: new Date(nowMs).toISOString(),
          revision: 1,
          spaceOwned: Boolean(creatorSpaceId),
        },
        recoveryCode,
        creatorSessionToken,
        creatorSessionExpiresAt: expiresAt,
      };
    } catch (error) {
      if (isUniqueConstraintError(error, "quizzes.slug") && attempt < 2) {
        slug = generateSlug();
        continue;
      }
      console.error("Failed to create quiz:", error);
      throw new Error("Could not save quiz right now.");
    }
  }

  throw new Error("Could not generate a unique quiz link.");
}

/**
 * Only explicitly public quizzes (is_public = 1) appear in Discover.
 * Private-by-link quizzes are never leaked in public listings.
 */
export async function listPublicQuizzes(
  db: D1Database,
  limitCount = 24,
): Promise<PublicQuizSummaryDto[]> {
  const limit = Math.min(50, Math.max(1, limitCount));
  const { results } = await db
    .prepare(
      `SELECT
         q.id, q.slug, q.title, q.description, q.category, q.creator_name,
         q.cover_key, q.locale, q.is_public, q.is_closed, q.is_locked,
         q.submission_count, q.created_at,
         COUNT(qq.id) AS question_count
       FROM quizzes q
       LEFT JOIN quiz_questions qq ON qq.quiz_id = q.id
       WHERE q.deleted_at IS NULL AND q.restore_pending = 0 AND q.is_public = 1
       GROUP BY q.id
       ORDER BY q.created_at DESC
       LIMIT ?1`,
    )
    .bind(limit)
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
      submission_count: number;
      created_at: number;
      question_count: number;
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
    submissionCount: Number(row.submission_count),
    questionCount: Number(row.question_count),
    createdAt: new Date(Number(row.created_at)).toISOString(),
  }));
}

/**
 * Only open, explicitly public, non-deleted quizzes may enter sitemap.xml.
 */
export async function listIndexablePublicQuizzes(
  db: D1Database,
): Promise<Array<{ slug: string; updatedAt: string }>> {
  const { results } = await db
    .prepare(
      `SELECT slug, updated_at
       FROM quizzes
       WHERE is_public = 1 AND is_closed = 0 AND deleted_at IS NULL AND restore_pending = 0
       ORDER BY updated_at DESC
       LIMIT 49996`,
    )
    .all<{ slug: string; updated_at: number }>();

  return (results ?? []).map((row) => ({
    slug: row.slug,
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  }));
}

/**
 * Public-only metadata lookup. Never reads questions, answer keys, notes, or creator hashes.
 */
export async function getPublicQuizSeoMetadata(
  db: D1Database,
  slug: string,
): Promise<{
  slug: string;
  title: string;
  description: string;
  category: string;
  creatorName: string;
  isClosed: boolean;
  updatedAt: string;
} | null> {
  const row = await db
    .prepare(
      `SELECT slug, title, description, category, creator_name, is_closed, updated_at
       FROM quizzes
       WHERE slug = ?1 AND is_public = 1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{
      slug: string;
      title: string;
      description: string;
      category: string;
      creator_name: string;
      is_closed: number;
      updated_at: number;
    }>();

  if (!row) return null;
  return {
    slug: row.slug,
    title: row.title,
    description: row.description,
    category: row.category,
    creatorName: row.creator_name,
    isClosed: Boolean(row.is_closed),
    updatedAt: new Date(Number(row.updated_at)).toISOString(),
  };
}

export async function listCreatorQuizzes(
  db: D1Database,
  rawSessionToken: string | undefined,
  rawSpaceSessionToken?: string,
): Promise<CreatorQuizSummaryDto[]> {
  const byId = new Map<string, CreatorQuizSummaryDto>();

  // 1. Quizzes owned by the authenticated Creator Space (authoritative across devices).
  if (rawSpaceSessionToken && rawSpaceSessionToken.length >= 24) {
    const spaceSession = await resolveSpaceSession(db, rawSpaceSessionToken);
    if (spaceSession) {
      const { results: spaceRows } = await db
        .prepare(
          `SELECT
             q.id, q.slug, q.title, q.description, q.category, q.creator_name,
             q.cover_key, q.locale, q.is_public, q.is_closed, q.is_locked, q.revision,
             q.submission_count, q.created_at, q.updated_at,
             (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
             (SELECT CAST(ROUND(AVG(a.percentage)) AS INTEGER) FROM attempts a WHERE a.quiz_id = q.id) AS average_percentage
           FROM quiz_space_ownership qso
           INNER JOIN quizzes q ON q.id = qso.quiz_id
           WHERE qso.space_id = ?1
             AND q.deleted_at IS NULL
             AND q.restore_pending = 0
           ORDER BY q.created_at DESC`,
        )
        .bind(spaceSession.spaceId)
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
          question_count: number;
          average_percentage: number | null;
        }>();

      for (const row of spaceRows ?? []) {
        byId.set(row.id, {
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
          revision: Number(row.revision ?? 1),
          spaceOwned: true,
          submissionCount: Number(row.submission_count),
          questionCount: Number(row.question_count),
          averagePercentage:
            row.average_percentage === null
              ? null
              : Number(row.average_percentage),
          createdAt: new Date(Number(row.created_at)).toISOString(),
          updatedAt: new Date(Number(row.updated_at)).toISOString(),
        });
      }
    }
  }

  // 2. Quizzes accessible via legacy per-quiz creator_sessions cookie (preserved during transition).
  if (rawSessionToken && rawSessionToken.length >= 16) {
    const tokenHash = await hashToken(rawSessionToken);
    const nowMs = Date.now();

    const { results } = await db
      .prepare(
        `SELECT
           q.id, q.slug, q.title, q.description, q.category, q.creator_name,
           q.cover_key, q.locale, q.is_public, q.is_closed, q.is_locked, q.revision,
           q.submission_count, q.created_at, q.updated_at,
           (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id = q.id) AS question_count,
           (SELECT CAST(ROUND(AVG(a.percentage)) AS INTEGER) FROM attempts a WHERE a.quiz_id = q.id) AS average_percentage
         FROM creator_sessions cs
         INNER JOIN quizzes q ON q.id = cs.quiz_id
         WHERE cs.token_hash = ?1
           AND cs.revoked_at IS NULL
           AND cs.expires_at > ?2
           AND q.deleted_at IS NULL
           AND q.restore_pending = 0
         ORDER BY q.created_at DESC`,
      )
      .bind(tokenHash, nowMs)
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
        question_count: number;
        average_percentage: number | null;
      }>();

    for (const row of results ?? []) {
      if (byId.has(row.id)) continue;
      byId.set(row.id, {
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
        revision: Number(row.revision ?? 1),
        spaceOwned: false,
        submissionCount: Number(row.submission_count),
        questionCount: Number(row.question_count),
        averagePercentage:
          row.average_percentage === null
            ? null
            : Number(row.average_percentage),
        createdAt: new Date(Number(row.created_at)).toISOString(),
        updatedAt: new Date(Number(row.updated_at)).toISOString(),
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export async function getPublicQuizBySlug(
  db: D1Database,
  slug: string,
  participantTokenHash: string | null,
): Promise<PublicQuizDto | null> {
  const quizRow = await db
    .prepare(
      `SELECT id, slug, title, description, category, creator_name, cover_key,
              locale, is_public, is_closed, is_locked, submission_count, created_at
       FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{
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
      submission_count: number;
      created_at: number;
    }>();

  if (!quizRow) return null;

  // Strictly select public question columns ONLY — never correct_option_index or note.
  const { results: questionRows } = await db
    .prepare(
      `SELECT id, position, prompt, options
       FROM quiz_questions
       WHERE quiz_id = ?1
       ORDER BY position ASC`,
    )
    .bind(quizRow.id)
    .all<{
      id: string;
      position: number;
      prompt: string;
      options: string;
    }>();

  let alreadySubmitted = false;
  if (participantTokenHash) {
    const existing = await db
      .prepare(
        `SELECT id FROM attempts
         WHERE quiz_id = ?1 AND participant_token_hash = ?2
         LIMIT 1`,
      )
      .bind(quizRow.id, participantTokenHash)
      .first<{ id: string }>();
    alreadySubmitted = Boolean(existing);
  }

  return {
    id: quizRow.id,
    slug: quizRow.slug,
    title: quizRow.title,
    description: quizRow.description,
    category: quizRow.category,
    creatorName: quizRow.creator_name,
    coverKey: quizRow.cover_key,
    locale: quizRow.locale,
    isPublic: Boolean(quizRow.is_public),
    isClosed: Boolean(quizRow.is_closed),
    isLocked: Boolean(quizRow.is_locked),
    submissionCount: Number(quizRow.submission_count),
    createdAt: new Date(Number(quizRow.created_at)).toISOString(),
    questions: (questionRows ?? []).map((q) => ({
      id: q.id,
      position: Number(q.position),
      prompt: q.prompt,
      options: parseOptions(q.options),
    })),
    alreadySubmitted,
  };
}

export async function getPublicQuizLeaderboard(
  db: D1Database,
  slug: string,
): Promise<{
  quiz: Pick<
    PublicQuizSummaryDto,
    "id" | "slug" | "title" | "category" | "creatorName" | "submissionCount"
  >;
  entries: LeaderboardEntryDto[];
}> {
  const quizRow = await db
    .prepare(
      `SELECT id, slug, title, category, creator_name, submission_count
       FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{
      id: string;
      slug: string;
      title: string;
      category: string;
      creator_name: string;
      submission_count: number;
    }>();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  // Strictly exclude individual answer choices & participant hashes.
  const { results } = await db
    .prepare(
      `SELECT player_name, score, total_questions, percentage, duration_seconds, completed_at
       FROM attempts
       WHERE quiz_id = ?1
       ORDER BY percentage DESC, score DESC, duration_seconds ASC, completed_at ASC
       LIMIT 50`,
    )
    .bind(quizRow.id)
    .all<RawAttemptRankingRow>();

  return {
    quiz: {
      id: quizRow.id,
      slug: quizRow.slug,
      title: quizRow.title,
      category: quizRow.category,
      creatorName: quizRow.creator_name,
      submissionCount: Number(quizRow.submission_count),
    },
    entries: mapRankings(results ?? []),
  };
}

export async function verifyCreatorSessionForSlug(
  db: D1Database,
  slug: string,
  rawToken: string | undefined,
  rawSpaceSessionToken?: string,
): Promise<{
  quizId: string;
  sessionId: string;
  via: "legacy" | "space";
} | null> {
  // Check Space ownership first when a Space session cookie is present.
  if (rawSpaceSessionToken && rawSpaceSessionToken.length >= 24) {
    const spaceSession = await resolveSpaceSession(db, rawSpaceSessionToken);
    if (spaceSession) {
      const owned = await db
        .prepare(
          `SELECT q.id AS quiz_id
           FROM quiz_space_ownership qso
           INNER JOIN quizzes q ON q.id = qso.quiz_id
           WHERE qso.space_id = ?1
             AND q.slug = ?2
             AND q.deleted_at IS NULL
           LIMIT 1`,
        )
        .bind(spaceSession.spaceId, slug)
        .first<{ quiz_id: string }>();

      if (owned) {
        return {
          quizId: owned.quiz_id,
          sessionId: spaceSession.sessionId,
          via: "space",
        };
      }
    }
  }

  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = await hashToken(rawToken);
  const nowMs = Date.now();

  const row = await db
    .prepare(
      `SELECT q.id AS quiz_id, cs.id AS session_id
       FROM creator_sessions cs
       INNER JOIN quizzes q ON q.id = cs.quiz_id
       WHERE cs.token_hash = ?1
         AND q.slug = ?2
         AND cs.revoked_at IS NULL
         AND q.deleted_at IS NULL
         AND cs.expires_at > ?3
       LIMIT 1`,
    )
    .bind(tokenHash, slug, nowMs)
    .first<{ quiz_id: string; session_id: string }>();

  if (!row) return null;
  return { quizId: row.quiz_id, sessionId: row.session_id, via: "legacy" };
}

export async function authenticateCreatorWithRecoveryCode(
  db: D1Database,
  slug: string,
  recoveryCode: string,
  existingCreatorToken?: string,
): Promise<{ sessionToken: string; expiresAt: Date }> {
  const quizRow = await db
    .prepare(
      `SELECT id, recovery_code_hash, recovery_locked_until
       FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<
      Pick<RawQuizRow, "id" | "recovery_code_hash" | "recovery_locked_until">
    >();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  const nowMs = Date.now();
  if (
    quizRow.recovery_locked_until !== null &&
    Number(quizRow.recovery_locked_until) > nowMs
  ) {
    throw new AppHttpError(
      429,
      "Too many invalid recovery attempts. Try again in 15 minutes.",
    );
  }

  const ok = await verifyRecoveryCode(recoveryCode, quizRow.recovery_code_hash);
  if (!ok) {
    const failure = await recordFailedRecoveryAttempt(db, quizRow.id, nowMs);
    if (failure.locked) {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    throw new AppHttpError(401, "Invalid recovery code.");
  }

  // Re-check lockout atomically when clearing failure counters so a valid guess
  // racing against a 5th concurrent failure cannot bypass the lockout.
  const sessionToken = resolveSessionToken(existingCreatorToken);
  const tokenHash = await hashToken(sessionToken);
  const expiresAtMs = nowMs + SESSION_TTL_MS;

  const cleared = await db
    .prepare(
      `UPDATE quizzes
       SET recovery_failed_attempts = 0,
           recovery_locked_until = NULL,
           updated_at = ?2,
           revision = revision + 1
       WHERE id = ?1
         AND deleted_at IS NULL
         AND (recovery_locked_until IS NULL OR recovery_locked_until <= ?2)
       RETURNING id`,
    )
    .bind(quizRow.id, nowMs)
    .first<{ id: string }>();

  if (!cleared) {
    throw new AppHttpError(
      429,
      "Too many invalid recovery attempts. Try again in 15 minutes.",
    );
  }

  const upsertStmt = await upsertCreatorSessionStatement(
    db,
    quizRow.id,
    tokenHash,
    expiresAtMs,
    nowMs,
  );
  await upsertStmt.run();

  return {
    sessionToken,
    expiresAt: new Date(expiresAtMs),
  };
}

/**
 * Restore a soft-deleted quiz strictly inside the 30-day recovery window.
 * Restored quizzes always return private (is_public = 0) and closed (is_closed = 1).
 */
export async function restoreDeletedQuizWithRecoveryCode(
  db: D1Database,
  slug: string,
  recoveryCode: string,
  existingCreatorToken?: string,
): Promise<{ sessionToken: string; expiresAt: Date }> {
  const nowMs = Date.now();
  const recoveryCutoffMs = nowMs - DELETED_QUIZ_RECOVERY_MS;

  const quizRow = await db
    .prepare(
      `SELECT id, recovery_code_hash, recovery_locked_until
       FROM quizzes
       WHERE slug = ?1
         AND deleted_at IS NOT NULL
         AND deleted_at > ?2
       LIMIT 1`,
    )
    .bind(slug, recoveryCutoffMs)
    .first<
      Pick<RawQuizRow, "id" | "recovery_code_hash" | "recovery_locked_until">
    >();

  if (!quizRow) {
    throw new AppHttpError(
      404,
      "Deleted quiz not found or its 30-day recovery period has expired.",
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

  const ok = await verifyRecoveryCode(recoveryCode, quizRow.recovery_code_hash);
  if (!ok) {
    const failure = await recordFailedRecoveryAttempt(db, quizRow.id, nowMs);
    if (failure.locked) {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    throw new AppHttpError(401, "Invalid recovery code.");
  }

  // Re-check expiry cutoff AND lockout atomically inside the conditional UPDATE.
  const restoreNowMs = Date.now();
  const restoreCutoffMs = restoreNowMs - DELETED_QUIZ_RECOVERY_MS;
  const restored = await db
    .prepare(
      `UPDATE quizzes
       SET deleted_at = NULL,
           is_public = 0,
           is_closed = 1,
           recovery_failed_attempts = 0,
           recovery_locked_until = NULL,
           updated_at = ?2,
           revision = revision + 1
       WHERE id = ?1
         AND deleted_at IS NOT NULL
         AND deleted_at > ?3
         AND (recovery_locked_until IS NULL OR recovery_locked_until <= ?2)
       RETURNING id`,
    )
    .bind(quizRow.id, restoreNowMs, restoreCutoffMs)
    .first<{ id: string }>();

  if (!restored) {
    const stillExists = await db
      .prepare(
        `SELECT recovery_locked_until FROM quizzes WHERE id = ?1 LIMIT 1`,
      )
      .bind(quizRow.id)
      .first<{ recovery_locked_until: number | null }>();
    if (
      stillExists &&
      stillExists.recovery_locked_until !== null &&
      Number(stillExists.recovery_locked_until) > restoreNowMs
    ) {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    throw new AppHttpError(
      404,
      "Deleted quiz not found or its 30-day recovery period has expired.",
    );
  }

  const sessionToken = resolveSessionToken(existingCreatorToken);
  const tokenHash = await hashToken(sessionToken);
  const expiresAtMs = restoreNowMs + SESSION_TTL_MS;
  const upsertStmt = await upsertCreatorSessionStatement(
    db,
    quizRow.id,
    tokenHash,
    expiresAtMs,
    restoreNowMs,
  );
  await upsertStmt.run();

  return {
    sessionToken,
    expiresAt: new Date(expiresAtMs),
  };
}

/**
 * Permanently deletes expired soft-deleted quizzes in bounded batches.
 * ON DELETE CASCADE removes questions, sessions, attempts, and answers.
 */
export async function purgeExpiredDeletedQuizzes(
  db: D1Database,
  nowMs = Date.now(),
): Promise<number> {
  const cutoffMs = nowMs - DELETED_QUIZ_RECOVERY_MS;
  const res = await db
    .prepare(
      `DELETE FROM quizzes
       WHERE id IN (
         SELECT id
         FROM quizzes
         WHERE deleted_at IS NOT NULL AND deleted_at <= ?1
         ORDER BY deleted_at ASC
         LIMIT ?2
       )`,
    )
    .bind(cutoffMs, DELETED_QUIZ_PURGE_BATCH_SIZE)
    .run();
  return Number(res.meta.changes ?? 0);
}

export async function getCreatorQuizDetails(
  db: D1Database,
  slug: string,
  rawSessionToken: string | undefined,
  rawSpaceSessionToken?: string,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(
    db,
    slug,
    rawSessionToken,
    rawSpaceSessionToken,
  );
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  const quizRow = await db
    .prepare(
      `SELECT id, slug, title, description, category, creator_name, cover_key,
              locale, is_public, is_closed, is_locked, revision, submission_count,
              created_at, updated_at
       FROM quizzes
       WHERE id = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(session.quizId)
    .first<{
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
    }>();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  const { results: questionRows } = await db
    .prepare(
      `SELECT id, position, prompt, options, correct_option_index, note
       FROM quiz_questions
       WHERE quiz_id = ?1
       ORDER BY position ASC`,
    )
    .bind(quizRow.id)
    .all<{
      id: string;
      position: number;
      prompt: string;
      options: string;
      correct_option_index: number;
      note: string | null;
    }>();

  return {
    id: quizRow.id,
    slug: quizRow.slug,
    title: quizRow.title,
    description: quizRow.description,
    category: quizRow.category,
    creatorName: quizRow.creator_name,
    coverKey: quizRow.cover_key,
    locale: quizRow.locale,
    isPublic: Boolean(quizRow.is_public),
    isClosed: Boolean(quizRow.is_closed),
    isLocked: Boolean(quizRow.is_locked),
    revision: Number(quizRow.revision ?? 1),
    submissionCount: Number(quizRow.submission_count),
    createdAt: new Date(Number(quizRow.created_at)).toISOString(),
    updatedAt: new Date(Number(quizRow.updated_at)).toISOString(),
    questions: (questionRows ?? []).map((q) => ({
      id: q.id,
      position: Number(q.position),
      prompt: q.prompt,
      options: parseOptions(q.options),
      correctOptionIndex: Number(q.correct_option_index),
      note: q.note,
    })),
  };
}

export async function getCreatorDashboard(
  db: D1Database,
  slug: string,
  rawSessionToken: string | undefined,
  requestedPage = 1,
  rawSpaceSessionToken?: string,
): Promise<CreatorDashboardDto> {
  const quiz = await getCreatorQuizDetails(
    db,
    slug,
    rawSessionToken,
    rawSpaceSessionToken,
  );
  const requested =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, 100000)
      : 1;

  const aggregate = await db
    .prepare(
      `SELECT
         COUNT(*) AS total_submissions,
         CAST(ROUND(AVG(percentage)) AS INTEGER) AS average_percentage,
         MAX(score) AS highest_score,
         MIN(duration_seconds) AS fastest_duration_seconds
       FROM attempts
       WHERE quiz_id = ?1`,
    )
    .bind(quiz.id)
    .first<{
      total_submissions: number;
      average_percentage: number | null;
      highest_score: number | null;
      fastest_duration_seconds: number | null;
    }>();

  const totalSubmissions = Number(aggregate?.total_submissions ?? 0);
  const totalPages = Math.max(
    1,
    Math.ceil(totalSubmissions / CREATOR_PARTICIPANT_PAGE_SIZE),
  );
  const page = Math.min(requested, totalPages);
  const offset = (page - 1) * CREATOR_PARTICIPANT_PAGE_SIZE;

  const { results: rankingRows } = await db
    .prepare(
      `SELECT player_name, score, total_questions, percentage, duration_seconds, completed_at
       FROM attempts
       WHERE quiz_id = ?1
       ORDER BY percentage DESC, score DESC, duration_seconds ASC, completed_at ASC
       LIMIT 50`,
    )
    .bind(quiz.id)
    .all<RawAttemptRankingRow>();

  const { results: attemptRows } = await db
    .prepare(
      `SELECT id, player_name, score, total_questions, percentage, duration_seconds, completed_at
       FROM attempts
       WHERE quiz_id = ?1
       ORDER BY completed_at DESC, id DESC
       LIMIT ?2 OFFSET ?3`,
    )
    .bind(quiz.id, CREATOR_PARTICIPANT_PAGE_SIZE, offset)
    .all<{
      id: string;
      player_name: string;
      score: number;
      total_questions: number;
      percentage: number;
      duration_seconds: number;
      completed_at: number;
    }>();

  const questionById = new Map(quiz.questions.map((q) => [q.id, q]));
  const answersByAttempt = new Map<
    string,
    Array<{
      questionId: string;
      prompt: string;
      options: string[];
      selectedOptionIndex: number;
      correctOptionIndex: number;
      isCorrect: boolean;
    }>
  >();

  const pageAttempts = attemptRows ?? [];
  if (pageAttempts.length > 0) {
    const placeholders = pageAttempts.map((_, idx) => `?${idx + 1}`).join(", ");
    const { results: answerRows } = await db
      .prepare(
        `SELECT attempt_id, question_id, selected_option_index, is_correct
         FROM attempt_answers
         WHERE attempt_id IN (${placeholders})`,
      )
      .bind(...pageAttempts.map((row) => row.id))
      .all<{
        attempt_id: string;
        question_id: string;
        selected_option_index: number;
        is_correct: number;
      }>();

    for (const ans of answerRows ?? []) {
      const q = questionById.get(ans.question_id);
      if (!q) continue;
      const list = answersByAttempt.get(ans.attempt_id) ?? [];
      list.push({
        questionId: ans.question_id,
        prompt: q.prompt,
        options: q.options,
        selectedOptionIndex: Number(ans.selected_option_index),
        correctOptionIndex: q.correctOptionIndex,
        isCorrect: Boolean(ans.is_correct),
      });
      answersByAttempt.set(ans.attempt_id, list);
    }

    for (const [attemptId, list] of answersByAttempt.entries()) {
      list.sort(
        (a, b) =>
          (questionById.get(a.questionId)?.position ?? 0) -
          (questionById.get(b.questionId)?.position ?? 0),
      );
      answersByAttempt.set(attemptId, list);
    }
  }

  return {
    quiz,
    stats: {
      totalSubmissions,
      averagePercentage:
        aggregate?.average_percentage === null ||
        aggregate?.average_percentage === undefined
          ? null
          : Number(aggregate.average_percentage),
      highestScore:
        aggregate?.highest_score === null ||
        aggregate?.highest_score === undefined
          ? null
          : Number(aggregate.highest_score),
      fastestDurationSeconds:
        aggregate?.fastest_duration_seconds === null ||
        aggregate?.fastest_duration_seconds === undefined
          ? null
          : Number(aggregate.fastest_duration_seconds),
    },
    leaderboard: mapRankings(rankingRows ?? []),
    participants: pageAttempts.map((row) => ({
      attemptId: row.id,
      playerName: row.player_name,
      score: Number(row.score),
      totalQuestions: Number(row.total_questions),
      percentage: Number(row.percentage),
      durationSeconds: Number(row.duration_seconds),
      completedAt: new Date(Number(row.completed_at)).toISOString(),
      answers: answersByAttempt.get(row.id) ?? [],
    })),
    participantPagination: {
      page,
      pageSize: CREATOR_PARTICIPANT_PAGE_SIZE,
      totalParticipants: totalSubmissions,
      totalPages,
    },
  };
}

export async function updateQuizAsCreator(
  db: D1Database,
  slug: string,
  rawSessionToken: string | undefined,
  input: UpdateQuizInput,
  rawSpaceSessionToken?: string,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(
    db,
    slug,
    rawSessionToken,
    rawSpaceSessionToken,
  );
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  const nowMs = Date.now();
  const sets: string[] = ["updated_at = ?1", "revision = revision + 1"];
  const params: unknown[] = [nowMs];
  let paramIdx = 2;

  if (input.title !== undefined) {
    sets.push(`title = ?${paramIdx++}`);
    params.push(input.title);
  }
  if (input.description !== undefined) {
    sets.push(`description = ?${paramIdx++}`);
    params.push(input.description);
  }
  if (input.category !== undefined) {
    sets.push(`category = ?${paramIdx++}`);
    params.push(input.category);
  }
  if (input.creatorName !== undefined) {
    sets.push(`creator_name = ?${paramIdx++}`);
    params.push(input.creatorName);
  }
  if (input.coverKey !== undefined) {
    sets.push(`cover_key = ?${paramIdx++}`);
    params.push(input.coverKey);
  }
  if (input.isPublic !== undefined) {
    sets.push(`is_public = ?${paramIdx++}`);
    params.push(input.isPublic ? 1 : 0);
  }
  if (input.isClosed !== undefined) {
    sets.push(`is_closed = ?${paramIdx++}`);
    params.push(input.isClosed ? 1 : 0);
  }

  const idPlaceholder = `?${paramIdx++}`;
  params.push(session.quizId);

  let revisionGuardSql = "";
  if (input.expectedRevision !== undefined) {
    const revPlaceholder = `?${paramIdx++}`;
    params.push(input.expectedRevision);
    revisionGuardSql = ` AND revision = ${revPlaceholder}`;
  }

  if (input.questions === undefined) {
    const res = await db
      .prepare(
        `UPDATE quizzes
         SET ${sets.join(", ")}
         WHERE id = ${idPlaceholder} AND deleted_at IS NULL${revisionGuardSql}`,
      )
      .bind(...params)
      .run();

    if (Number(res.meta.changes ?? 0) === 0) {
      if (input.expectedRevision !== undefined) {
        const latest = await getCreatorQuizDetails(
          db,
          slug,
          rawSessionToken,
          rawSpaceSessionToken,
        );
        throw new AppHttpError(
          409,
          "This quiz was updated on another device. Reload the latest version before saving.",
          undefined,
          { code: "REVISION_CONFLICT", serverQuiz: latest },
        );
      }
      throw new AppHttpError(404, "Quiz not found.");
    }
    return getCreatorQuizDetails(
      db,
      slug,
      rawSessionToken,
      rawSpaceSessionToken,
    );
  }

  // Question edit: verify unlocked state AND revision AND rely on SQLite triggers.
  const current = await db
    .prepare(
      `SELECT id, is_locked, submission_count, revision FROM quizzes
       WHERE id = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(session.quizId)
    .first<{
      id: string;
      is_locked: number;
      submission_count: number;
      revision: number;
    }>();

  if (!current) {
    throw new AppHttpError(404, "Quiz not found.");
  }
  if (
    input.expectedRevision !== undefined &&
    Number(current.revision) !== input.expectedRevision
  ) {
    const latest = await getCreatorQuizDetails(
      db,
      slug,
      rawSessionToken,
      rawSpaceSessionToken,
    );
    throw new AppHttpError(
      409,
      "This quiz was updated on another device. Reload the latest version before saving.",
      undefined,
      { code: "REVISION_CONFLICT", serverQuiz: latest },
    );
  }
  if (Boolean(current.is_locked) || Number(current.submission_count) > 0) {
    throw new AppHttpError(
      409,
      "Questions and answer keys are locked after the first submission.",
    );
  }

  try {
    const revValue =
      input.expectedRevision !== undefined
        ? input.expectedRevision
        : Number(current.revision);
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `DELETE FROM quiz_questions
           WHERE quiz_id = ?1
             AND EXISTS (
               SELECT 1 FROM quizzes
               WHERE id = ?1
                 AND deleted_at IS NULL
                 AND is_locked = 0
                 AND submission_count = 0
                 AND revision = ?2
             )`,
        )
        .bind(session.quizId, revValue),
      ...input.questions.map((q, index) =>
        db
          .prepare(
            `INSERT INTO quiz_questions (
              id, quiz_id, position, prompt, options, correct_option_index, note
            )
            SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
            WHERE EXISTS (
              SELECT 1 FROM quizzes
              WHERE id = ?2
                AND deleted_at IS NULL
                AND is_locked = 0
                AND submission_count = 0
                AND revision = ?8
            )`,
          )
          .bind(
            generateUuid(),
            session.quizId,
            index,
            q.prompt,
            JSON.stringify(q.options),
            q.correctOptionIndex,
            q.note?.trim() || null,
            revValue,
          ),
      ),
      db
        .prepare(
          `UPDATE quizzes
           SET ${sets.join(", ")}
           WHERE id = ${idPlaceholder}
             AND deleted_at IS NULL
             AND is_locked = 0
             AND submission_count = 0${
               input.expectedRevision !== undefined
                 ? revisionGuardSql
                 : ` AND revision = ?${paramIdx}`
             }`,
        )
        .bind(
          ...params,
          ...(input.expectedRevision !== undefined ? [] : [revValue]),
        ),
    ];

    const batchResults = await db.batch(statements);
    const updateResult = batchResults[batchResults.length - 1];
    if (Number(updateResult?.meta.changes ?? 0) === 0) {
      const latest = await getCreatorQuizDetails(
        db,
        slug,
        rawSessionToken,
        rawSpaceSessionToken,
      );
      throw new AppHttpError(
        409,
        "This quiz was updated on another device. Reload the latest version before saving.",
        undefined,
        { code: "REVISION_CONFLICT", serverQuiz: latest },
      );
    }
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    const msg = errorMessage(error);
    if (msg.includes("QUIZ_LOCKED")) {
      throw new AppHttpError(
        409,
        "Questions and answer keys are locked after the first submission.",
      );
    }
    throw error;
  }

  return getCreatorQuizDetails(db, slug, rawSessionToken, rawSpaceSessionToken);
}

export async function softDeleteQuizAsCreator(
  db: D1Database,
  slug: string,
  rawSessionToken: string | undefined,
  rawSpaceSessionToken?: string,
): Promise<void> {
  const session = await verifyCreatorSessionForSlug(
    db,
    slug,
    rawSessionToken,
    rawSpaceSessionToken,
  );
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  const nowMs = Date.now();
  const [updateResult] = await db.batch([
    db
      .prepare(
        `UPDATE quizzes
         SET deleted_at = ?2,
             is_public = 0,
             is_closed = 1,
             updated_at = ?2,
             revision = revision + 1
         WHERE id = ?1 AND deleted_at IS NULL`,
      )
      .bind(session.quizId, nowMs),
    db
      .prepare(
        `UPDATE creator_sessions
         SET revoked_at = ?2
         WHERE quiz_id = ?1 AND revoked_at IS NULL`,
      )
      .bind(session.quizId, nowMs),
  ]);

  if (Number(updateResult?.meta.changes ?? 0) === 0) {
    throw new AppHttpError(404, "Quiz not found.");
  }
}

export async function revokeCreatorSessionForSlug(
  db: D1Database,
  slug: string,
  rawToken: string | undefined,
): Promise<void> {
  if (!rawToken) return;
  const tokenHash = await hashToken(rawToken);
  const nowMs = Date.now();

  await db
    .prepare(
      `UPDATE creator_sessions
       SET revoked_at = ?3
       WHERE token_hash = ?1
         AND quiz_id IN (SELECT id FROM quizzes WHERE slug = ?2)`,
    )
    .bind(tokenHash, slug, nowMs)
    .run();
}

export async function revokeAllCreatorSessions(
  db: D1Database,
  rawToken: string | undefined,
): Promise<void> {
  if (!rawToken) return;
  const tokenHash = await hashToken(rawToken);
  const nowMs = Date.now();

  await db
    .prepare(
      `UPDATE creator_sessions
       SET revoked_at = ?2
       WHERE token_hash = ?1 AND revoked_at IS NULL`,
    )
    .bind(tokenHash, nowMs)
    .run();
}

/**
 * Records a server-authoritative start timestamp so participants cannot forge
 * durationSeconds to game leaderboard tie-breakers.
 */
export async function startPlaySession(
  db: D1Database,
  slug: string,
  participantTokenHash: string,
): Promise<{
  startedAt: string | null;
  alreadySubmitted: boolean;
  isClosed: boolean;
}> {
  const quizRow = await db
    .prepare(
      `SELECT id, is_closed FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{ id: string; is_closed: number }>();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  const existingAttempt = await db
    .prepare(
      `SELECT id FROM attempts
       WHERE quiz_id = ?1 AND participant_token_hash = ?2
       LIMIT 1`,
    )
    .bind(quizRow.id, participantTokenHash)
    .first<{ id: string }>();

  if (existingAttempt) {
    return {
      startedAt: null,
      alreadySubmitted: true,
      isClosed: Boolean(quizRow.is_closed),
    };
  }

  if (Boolean(quizRow.is_closed)) {
    throw new AppHttpError(
      403,
      "This quiz is closed and no longer accepting submissions.",
    );
  }

  const nowMs = Date.now();
  await db
    .prepare(
      `INSERT OR IGNORE INTO play_sessions (id, quiz_id, participant_token_hash, started_at, submitted_at)
       VALUES (?1, ?2, ?3, ?4, NULL)`,
    )
    .bind(generateUuid(), quizRow.id, participantTokenHash, nowMs)
    .run();

  const sessionRow = await db
    .prepare(
      `SELECT started_at FROM play_sessions
       WHERE quiz_id = ?1 AND participant_token_hash = ?2
       LIMIT 1`,
    )
    .bind(quizRow.id, participantTokenHash)
    .first<{ started_at: number }>();

  return {
    startedAt: new Date(Number(sessionRow?.started_at ?? nowMs)).toISOString(),
    alreadySubmitted: false,
    isClosed: false,
  };
}

export async function getParticipantOwnResult(
  db: D1Database,
  slug: string,
  participantTokenHash: string | null,
): Promise<AttemptResultDto | null> {
  if (!participantTokenHash) return null;

  const quizRow = await db
    .prepare(
      `SELECT id, slug FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{ id: string; slug: string }>();

  if (!quizRow) return null;

  const attemptRow = await db
    .prepare(
      `SELECT id, player_name, score, total_questions, percentage, duration_seconds, completed_at
       FROM attempts
       WHERE quiz_id = ?1 AND participant_token_hash = ?2
       LIMIT 1`,
    )
    .bind(quizRow.id, participantTokenHash)
    .first<{
      id: string;
      player_name: string;
      score: number;
      total_questions: number;
      percentage: number;
      duration_seconds: number;
      completed_at: number;
    }>();

  if (!attemptRow) return null;

  const { results: questionRows } = await db
    .prepare(
      `SELECT id, quiz_id, position, prompt, options, correct_option_index, note
       FROM quiz_questions
       WHERE quiz_id = ?1
       ORDER BY position ASC`,
    )
    .bind(quizRow.id)
    .all<RawQuestionRow>();

  const { results: answerRows } = await db
    .prepare(
      `SELECT question_id, selected_option_index, is_correct
       FROM attempt_answers
       WHERE attempt_id = ?1`,
    )
    .bind(attemptRow.id)
    .all<{
      question_id: string;
      selected_option_index: number;
      is_correct: number;
    }>();

  const answerByQuestionId = new Map(
    (answerRows ?? []).map((a) => [a.question_id, a]),
  );

  return {
    attemptId: attemptRow.id,
    quizSlug: quizRow.slug,
    playerName: attemptRow.player_name,
    score: Number(attemptRow.score),
    totalQuestions: Number(attemptRow.total_questions),
    percentage: Number(attemptRow.percentage),
    durationSeconds: Number(attemptRow.duration_seconds),
    completedAt: new Date(Number(attemptRow.completed_at)).toISOString(),
    breakdown: (questionRows ?? [])
      .map((q) => {
        const ans = answerByQuestionId.get(q.id);
        if (!ans) return null;
        return {
          questionId: q.id,
          prompt: q.prompt,
          options: parseOptions(q.options),
          selectedOptionIndex: Number(ans.selected_option_index),
          correctOptionIndex: Number(q.correct_option_index),
          isCorrect: Boolean(ans.is_correct),
          note: q.note,
        };
      })
      .filter((item): item is AttemptBreakdownItemDto => item !== null),
  };
}

/**
 * Server-authoritative scoring, server-computed duration, duplicate prevention,
 * and atomic first-submission question locking via D1 batch + SQLite triggers.
 */
export async function submitQuizAttempt(
  db: D1Database,
  slug: string,
  participantTokenHash: string,
  input: SubmitAttemptInput,
): Promise<AttemptResultDto> {
  const quizRow = await db
    .prepare(
      `SELECT id, slug, is_closed FROM quizzes
       WHERE slug = ?1 AND deleted_at IS NULL AND restore_pending = 0
       LIMIT 1`,
    )
    .bind(slug)
    .first<{ id: string; slug: string; is_closed: number }>();

  if (!quizRow) {
    throw new AppHttpError(404, "Quiz not found.");
  }

  const existingAttempt = await db
    .prepare(
      `SELECT id FROM attempts
       WHERE quiz_id = ?1 AND participant_token_hash = ?2
       LIMIT 1`,
    )
    .bind(quizRow.id, participantTokenHash)
    .first<{ id: string }>();

  if (existingAttempt) {
    throw new AppHttpError(
      409,
      "This browser has already submitted an attempt for this quiz.",
    );
  }

  if (Boolean(quizRow.is_closed)) {
    throw new AppHttpError(
      403,
      "This quiz is closed and no longer accepting submissions.",
    );
  }

  const playSession = await db
    .prepare(
      `SELECT id, started_at FROM play_sessions
       WHERE quiz_id = ?1 AND participant_token_hash = ?2
       LIMIT 1`,
    )
    .bind(quizRow.id, participantTokenHash)
    .first<{ id: string; started_at: number }>();

  if (!playSession) {
    throw new AppHttpError(
      400,
      "Please start the quiz before submitting answers.",
    );
  }

  const { results: questionRows } = await db
    .prepare(
      `SELECT id, quiz_id, position, prompt, options, correct_option_index, note
       FROM quiz_questions
       WHERE quiz_id = ?1
       ORDER BY position ASC`,
    )
    .bind(quizRow.id)
    .all<RawQuestionRow>();

  const questions = questionRows ?? [];
  if (questions.length === 0) {
    throw new AppHttpError(400, "Quiz has no questions.");
  }

  const answersByQuestionId = new Map<string, number>();
  for (const ans of input.answers) {
    if (answersByQuestionId.has(ans.questionId)) {
      throw new AppHttpError(400, "Duplicate question answer detected.");
    }
    answersByQuestionId.set(ans.questionId, ans.selectedOptionIndex);
  }

  if (answersByQuestionId.size !== questions.length) {
    throw new AppHttpError(400, "Answer every question before submitting.");
  }

  let score = 0;
  const evaluated = questions.map((q) => {
    const options = parseOptions(q.options);
    const selectedOptionIndex = answersByQuestionId.get(q.id);
    if (
      selectedOptionIndex === undefined ||
      selectedOptionIndex < 0 ||
      selectedOptionIndex >= options.length
    ) {
      throw new AppHttpError(400, "Invalid answer choice submitted.");
    }
    const correctOptionIndex = Number(q.correct_option_index);
    const isCorrect = selectedOptionIndex === correctOptionIndex;
    if (isCorrect) score += 1;
    return {
      question: q,
      options,
      correctOptionIndex,
      selectedOptionIndex,
      isCorrect,
    };
  });

  const nowMs = Date.now();
  const durationSeconds = Math.max(
    1,
    Math.min(
      MAX_DURATION_SECONDS,
      Math.round((nowMs - Number(playSession.started_at)) / 1000),
    ),
  );
  const totalQuestions = questions.length;
  const percentage = Math.round((score / totalQuestions) * 100);
  const playerName = input.playerName?.trim() || generateGuestName();
  const attemptId = generateUuid();

  try {
    // Batch executes atomically in D1 SQLite. SQLite triggers guarantee:
    //   - Closed/deleted quiz rejects attempt (QUIZ_CLOSED_OR_DELETED)
    //   - Missing play session rejects attempt (PLAY_SESSION_MISSING)
    //   - Duplicate submission hits UNIQUE(quiz_id, participant_token_hash)
    //   - Concurrent question replacement triggers FK constraint violation -> rollback
    const statements: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO attempts (
             id, quiz_id, participant_token_hash, player_name, score,
             total_questions, percentage, duration_seconds, completed_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
        )
        .bind(
          attemptId,
          quizRow.id,
          participantTokenHash,
          playerName,
          score,
          totalQuestions,
          percentage,
          durationSeconds,
          nowMs,
        ),
      ...evaluated.map((item) =>
        db
          .prepare(
            `INSERT INTO attempt_answers (
               id, attempt_id, question_id, selected_option_index, is_correct
             ) VALUES (?1, ?2, ?3, ?4, ?5)`,
          )
          .bind(
            generateUuid(),
            attemptId,
            item.question.id,
            item.selectedOptionIndex,
            item.isCorrect ? 1 : 0,
          ),
      ),
      db
        .prepare(`UPDATE play_sessions SET submitted_at = ?2 WHERE id = ?1`)
        .bind(playSession.id, nowMs),
      db
        .prepare(
          `UPDATE quizzes
           SET is_locked = 1,
               submission_count = submission_count + 1,
               updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(quizRow.id, nowMs),
    ];

    await db.batch(statements);
  } catch (error) {
    const msg = errorMessage(error);
    if (isUniqueConstraintError(error, "attempts")) {
      throw new AppHttpError(
        409,
        "This browser has already submitted an attempt for this quiz.",
      );
    }
    if (msg.includes("QUIZ_CLOSED_OR_DELETED")) {
      throw new AppHttpError(
        403,
        "This quiz is closed and no longer accepting submissions.",
      );
    }
    if (msg.includes("PLAY_SESSION_MISSING")) {
      throw new AppHttpError(
        400,
        "Please start the quiz before submitting answers.",
      );
    }
    if (/FOREIGN KEY constraint failed/i.test(msg)) {
      throw new AppHttpError(
        400,
        "Quiz questions were updated. Please reload and try again.",
      );
    }
    console.error("Failed to submit attempt:", error);
    throw new Error("Could not submit answers right now.");
  }

  return {
    attemptId,
    quizSlug: quizRow.slug,
    playerName,
    score,
    totalQuestions,
    percentage,
    durationSeconds,
    completedAt: new Date(nowMs).toISOString(),
    breakdown: evaluated.map((item) => ({
      questionId: item.question.id,
      prompt: item.question.prompt,
      options: item.options,
      selectedOptionIndex: item.selectedOptionIndex,
      correctOptionIndex: item.correctOptionIndex,
      isCorrect: item.isCorrect,
      note: item.question.note,
    })),
  };
}
