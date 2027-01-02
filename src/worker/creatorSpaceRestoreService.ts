import { z } from "zod";
import {
  creatorSpaceBackupAttemptSchema,
  creatorSpaceBackupParticipantSchema,
  creatorSpaceBackupQuizSchema,
} from "../shared/creatorSpaceBackupSnapshot.ts";
import {
  generateRecoveryCode,
  generateSlug,
  generateUuid,
  hashRecoveryCode,
  hashToken,
} from "./crypto.ts";
import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";

const manifestItemSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("quiz"),
      quiz: creatorSpaceBackupQuizSchema,
      expectedParticipantCount: z.number().int().min(0).max(100000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("attempt"),
      id: z.string().min(1).max(128),
      sourceQuizId: z.string().min(1).max(128),
      participant: creatorSpaceBackupParticipantSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("personal_attempt"),
      id: z.string().min(1).max(128),
      quizId: z.string().min(1).max(128),
      attempt: creatorSpaceBackupAttemptSchema,
    })
    .strict(),
]);

export type CreatorSpaceRestoreManifestItem = z.infer<
  typeof manifestItemSchema
>;

export interface BeginCreatorSpaceRestoreInput {
  sourceSpaceId: string;
  expectedQuizCount: number;
  expectedQuestionCount: number;
  expectedAttemptCount: number;
  expectedPersonalAttemptCount: number;
  expectedManifestChunks: number;
  snapshotHash: string;
  preferences: {
    defaultCreatorName: string | null;
    locale: "en" | "hi";
    defaultIsPublic: boolean;
    syncPersonalHistory: boolean;
  };
}

async function getRestoreJob(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
) {
  const job = await db
    .prepare(
      `SELECT id, space_id, source_space_id, mode, status,
         expected_quiz_count, expected_question_count, expected_attempt_count,
         expected_personal_attempt_count, expected_manifest_chunks,
         target_space_revision, snapshot_hash, preferences_json, preferences_restored, preflight_cursor, expires_at
       FROM creator_space_restore_jobs
       WHERE id = ?1 AND space_id = ?2
       LIMIT 1`,
    )
    .bind(restoreId, session.spaceId)
    .first<{
      id: string;
      space_id: string;
      source_space_id: string;
      mode: "same_space" | "clone";
      status:
        | "staging"
        | "preflighting"
        | "preflighted"
        | "restoring"
        | "completed"
        | "failed";
      expected_quiz_count: number;
      expected_question_count: number;
      expected_attempt_count: number;
      expected_personal_attempt_count: number;
      expected_manifest_chunks: number;
      target_space_revision: number;
      snapshot_hash: string;
      preferences_json: string;
      preferences_restored: number;
      preflight_cursor: number;
      expires_at: number;
    }>();

  if (!job) throw new AppHttpError(404, "Backup restore session not found.");
  if (Number(job.expires_at) <= Date.now()) {
    if (job.status === "restoring") {
      await db
        .prepare(
          "UPDATE creator_space_restore_jobs SET expires_at = ?2, updated_at = ?3 WHERE id = ?1 AND status = 'restoring'",
        )
        .bind(restoreId, Date.now() + 30 * 24 * 60 * 60 * 1000, Date.now())
        .run();
    } else if (job.status !== "completed") {
      await db
        .prepare("DELETE FROM creator_space_restore_jobs WHERE id = ?1")
        .bind(restoreId)
        .run();
      throw new AppHttpError(
        410,
        "This unfinished restore session expired. Start the restore again.",
      );
    }
  }
  return job;
}

export async function beginCreatorSpaceRestore(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  input: BeginCreatorSpaceRestoreInput,
): Promise<{
  restoreId: string;
  mode: "same_space" | "clone";
  expiresAt: string;
}> {
  const counts = [
    input.expectedQuizCount,
    input.expectedQuestionCount,
    input.expectedAttemptCount,
    input.expectedPersonalAttemptCount,
    input.expectedManifestChunks,
  ];
  if (
    counts.some((value) => !Number.isSafeInteger(value) || value < 0) ||
    input.expectedQuizCount > 10000 ||
    input.expectedQuestionCount > 100000 ||
    input.expectedAttemptCount > 100000 ||
    input.expectedPersonalAttemptCount > 100000 ||
    input.expectedManifestChunks < 1 ||
    input.expectedManifestChunks > 10000 ||
    input.sourceSpaceId.length < 1 ||
    input.sourceSpaceId.length > 128 ||
    !/^[a-f0-9]{64}$/i.test(input.snapshotHash)
  ) {
    throw new AppHttpError(400, "Backup restore manifest limits are invalid.");
  }

  const space = await db
    .prepare(
      "SELECT revision FROM creator_spaces WHERE id = ?1 AND status = 'active' LIMIT 1",
    )
    .bind(session.spaceId)
    .first<{ revision: number }>();
  if (!space) throw new AppHttpError(404, "Creator Space not found.");

  const restoreId = generateUuid();
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
  const mode = input.sourceSpaceId === session.spaceId ? "same_space" : "clone";

  try {
    await db
      .prepare(
        `INSERT INTO creator_space_restore_jobs (
          id, space_id, source_space_id, mode, status,
          expected_quiz_count, expected_question_count, expected_attempt_count,
          expected_personal_attempt_count, expected_manifest_chunks,
          target_space_revision, snapshot_hash, preferences_json, preflight_cursor, created_at, updated_at, expires_at
        ) VALUES (?1, ?2, ?3, ?4, 'staging', ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, ?13, ?13, ?14)`,
      )
      .bind(
        restoreId,
        session.spaceId,
        input.sourceSpaceId,
        mode,
        input.expectedQuizCount,
        input.expectedQuestionCount,
        input.expectedAttemptCount,
        input.expectedPersonalAttemptCount,
        input.expectedManifestChunks,
        Number(space.revision),
        input.snapshotHash,
        JSON.stringify(input.preferences),
        now,
        expiresAt,
      )
      .run();
  } catch {
    throw new AppHttpError(
      409,
      "A backup restore is already in progress for this Creator Space.",
    );
  }

  return { restoreId, mode, expiresAt: new Date(expiresAt).toISOString() };
}

export async function stageCreatorSpaceRestoreManifest(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
  chunkIndex: number,
  rawItems: unknown,
): Promise<{ staged: number; alreadyStaged: boolean }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status !== "staging") {
    throw new AppHttpError(
      409,
      "The restore manifest is no longer accepting chunks.",
    );
  }
  if (
    !Number.isSafeInteger(chunkIndex) ||
    chunkIndex < 0 ||
    chunkIndex >= Number(job.expected_manifest_chunks)
  ) {
    throw new AppHttpError(400, "Invalid backup manifest chunk index.");
  }
  const parsed = z.array(manifestItemSchema).max(50).safeParse(rawItems);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid backup manifest chunk.",
    );
  }

  const items = parsed.data;
  const payloadHash = await hashToken(JSON.stringify({ chunkIndex, items }));
  const existingChunk = await db
    .prepare(
      "SELECT payload_hash FROM creator_space_restore_manifest_chunks WHERE restore_id = ?1 AND chunk_index = ?2 LIMIT 1",
    )
    .bind(restoreId, chunkIndex)
    .first<{ payload_hash: string }>();
  if (existingChunk) {
    if (existingChunk.payload_hash !== payloadHash) {
      throw new AppHttpError(
        409,
        "This backup manifest chunk was already received with different contents.",
      );
    }
    return { staged: items.length, alreadyStaged: true };
  }

  const now = Date.now();
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO creator_space_restore_manifest_chunks (restore_id, chunk_index, payload_hash, created_at) VALUES (?1, ?2, ?3, ?4)",
      )
      .bind(restoreId, chunkIndex, payloadHash, now),
  ];

  for (const item of items) {
    if (item.kind === "quiz") {
      if (!item.quiz.slug) {
        throw new AppHttpError(
          400,
          "A Creator Space quiz is missing its original share link.",
        );
      }
      if (
        item.quiz.questions.some(
          (question) =>
            !Number.isInteger(question.correctIndex) ||
            (question.correctIndex ?? -1) < 0 ||
            (question.correctIndex ?? 99) >= question.options.length,
        )
      ) {
        throw new AppHttpError(
          400,
          "A Creator Space quiz is missing a valid answer key.",
        );
      }
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_restore_objects (
            restore_id, kind, source_id, source_quiz_id, source_slug,
            payload_json, expected_participant_count, status
          ) VALUES (?1, 'quiz', ?2, ?2, ?3, ?4, ?5, 'staged')`,
          )
          .bind(
            restoreId,
            item.quiz.id,
            item.quiz.slug,
            JSON.stringify(item.quiz),
            item.expectedParticipantCount,
          ),
      );
      for (const question of item.quiz.questions) {
        statements.push(
          db
            .prepare(
              `INSERT INTO creator_space_restore_objects (
              restore_id, kind, source_id, source_quiz_id, payload_json, status
            ) VALUES (?1, 'question', ?2, ?3, ?4, 'staged')`,
            )
            .bind(
              restoreId,
              question.id,
              item.quiz.id,
              JSON.stringify(question),
            ),
        );
      }
    } else if (item.kind === "attempt") {
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_restore_objects (
            restore_id, kind, source_id, source_quiz_id, payload_json, status
          ) VALUES (?1, 'attempt', ?2, ?3, ?4, 'staged')`,
          )
          .bind(
            restoreId,
            item.id,
            item.sourceQuizId,
            JSON.stringify(item.participant),
          ),
      );
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_restore_objects (
            restore_id, kind, source_id, source_quiz_id, payload_json, status
          ) VALUES (?1, 'personal_attempt', ?2, ?3, ?4, 'staged')`,
          )
          .bind(restoreId, item.id, item.quizId, JSON.stringify(item.attempt)),
      );
    }
  }

  try {
    await db.batch(statements);
  } catch {
    throw new AppHttpError(
      409,
      "The backup manifest contains duplicate or conflicting record IDs.",
    );
  }

  return { staged: items.length, alreadyStaged: false };
}

export async function preflightCreatorSpaceRestore(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
): Promise<{
  status: "preflighting" | "preflighted";
  processed: number;
  total: number;
  nextCursor: number;
}> {
  let job = await getRestoreJob(db, session, restoreId);
  if (
    job.status === "preflighted" ||
    job.status === "restoring" ||
    job.status === "completed"
  ) {
    const total = await db
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1",
      )
      .bind(restoreId)
      .first<{ total: number }>();
    return {
      status: "preflighted",
      processed: Number(total?.total ?? 0),
      total: Number(total?.total ?? 0),
      nextCursor: Number(job.preflight_cursor),
    };
  }
  if (job.status === "staging") {
    const chunks = await db
      .prepare(
        "SELECT COUNT(*) AS total, MIN(chunk_index) AS first_index, MAX(chunk_index) AS last_index FROM creator_space_restore_manifest_chunks WHERE restore_id = ?1",
      )
      .bind(restoreId)
      .first<{
        total: number;
        first_index: number | null;
        last_index: number | null;
      }>();
    if (
      Number(chunks?.total ?? 0) !== Number(job.expected_manifest_chunks) ||
      Number(chunks?.first_index ?? -1) !== 0 ||
      Number(chunks?.last_index ?? -1) !==
        Number(job.expected_manifest_chunks) - 1
    ) {
      throw new AppHttpError(409, "The backup manifest is incomplete.");
    }

    const counts = await db
      .prepare(
        "SELECT kind, COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1 GROUP BY kind",
      )
      .bind(restoreId)
      .all<{ kind: string; total: number }>();
    const byKind = new Map(
      (counts.results ?? []).map((row) => [row.kind, Number(row.total)]),
    );
    const quizCount = byKind.get("quiz") ?? 0;
    const questionCount = byKind.get("question") ?? 0;
    const attemptCount = byKind.get("attempt") ?? 0;
    const personalCount = byKind.get("personal_attempt") ?? 0;
    if (
      quizCount !== Number(job.expected_quiz_count) ||
      questionCount !== Number(job.expected_question_count) ||
      attemptCount !== Number(job.expected_attempt_count) ||
      personalCount !== Number(job.expected_personal_attempt_count)
    ) {
      throw new AppHttpError(
        409,
        "The backup manifest record counts do not match the snapshot.",
      );
    }

    const missingQuizReferences = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM creator_space_restore_objects a
         LEFT JOIN creator_space_restore_objects q
           ON q.restore_id = a.restore_id AND q.kind = 'quiz' AND q.source_id = a.source_quiz_id
         WHERE a.restore_id = ?1 AND a.kind IN ('question', 'attempt') AND q.source_id IS NULL`,
      )
      .bind(restoreId)
      .first<{ total: number }>();
    if (Number(missingQuizReferences?.total ?? 0) > 0) {
      throw new AppHttpError(
        400,
        "The backup contains records for a quiz that is missing from the snapshot.",
      );
    }

    const participantCountMismatch = await db
      .prepare(
        `SELECT COUNT(*) AS total
         FROM creator_space_restore_objects q
         WHERE q.restore_id = ?1 AND q.kind = 'quiz'
           AND q.expected_participant_count != (
             SELECT COUNT(*) FROM creator_space_restore_objects a
             WHERE a.restore_id = q.restore_id AND a.kind = 'attempt'
               AND a.source_quiz_id = q.source_id
           )`,
      )
      .bind(restoreId)
      .first<{ total: number }>();
    if (Number(participantCountMismatch?.total ?? 0) > 0) {
      throw new AppHttpError(
        409,
        "The backup participant counts do not match the quiz manifest.",
      );
    }

    await db
      .prepare(
        "UPDATE creator_space_restore_jobs SET status = 'preflighting', preflight_cursor = 0, updated_at = ?2 WHERE id = ?1 AND status = 'staging'",
      )
      .bind(restoreId, Date.now())
      .run();
    job = { ...job, status: "preflighting", preflight_cursor: 0 };
  }

  if (job.status !== "preflighting") {
    throw new AppHttpError(
      409,
      "The backup restore is not ready for preflight.",
    );
  }

  const { results } = await db
    .prepare(
      `SELECT sequence, kind, source_id, source_quiz_id, source_slug, payload_json
       FROM creator_space_restore_objects
       WHERE restore_id = ?1 AND sequence > ?2
       ORDER BY sequence ASC
       LIMIT 50`,
    )
    .bind(restoreId, Number(job.preflight_cursor))
    .all<{
      sequence: number;
      kind: "quiz" | "question" | "attempt" | "personal_attempt";
      source_id: string;
      source_quiz_id: string | null;
      source_slug: string | null;
      payload_json: string | null;
    }>();

  const rows = results ?? [];
  const updates: D1PreparedStatement[] = [];
  const quizCache = new Map<string, ReturnType<typeof parseStoredQuiz>>();
  for (const row of rows) {
    if (row.kind === "attempt") {
      if (!row.payload_json || !row.source_quiz_id) {
        throw new AppHttpError(
          400,
          "A participant result is missing its preflight data.",
        );
      }
      let participantValue: unknown;
      try {
        participantValue = JSON.parse(row.payload_json);
      } catch {
        throw new AppHttpError(
          400,
          "A participant result contains invalid data.",
        );
      }
      const participant =
        creatorSpaceBackupParticipantSchema.safeParse(participantValue);
      if (
        !participant.success ||
        participant.data.attemptId !== row.source_id
      ) {
        throw new AppHttpError(
          400,
          "A participant result failed backup validation.",
        );
      }
      let quiz = quizCache.get(row.source_quiz_id);
      if (!quiz) {
        const quizRow = await db
          .prepare(
            "SELECT payload_json FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'quiz' AND source_id = ?2 LIMIT 1",
          )
          .bind(restoreId, row.source_quiz_id)
          .first<{ payload_json: string | null }>();
        if (!quizRow?.payload_json) {
          throw new AppHttpError(
            400,
            "A participant result references a missing quiz.",
          );
        }
        quiz = parseStoredQuiz(quizRow.payload_json);
        quizCache.set(row.source_quiz_id, quiz);
      }
      validateParticipantAgainstQuiz(participant.data, quiz);
    } else if (row.kind === "personal_attempt") {
      if (!row.payload_json || !row.source_quiz_id) {
        throw new AppHttpError(
          400,
          "A personal history record is missing its preflight data.",
        );
      }
      let attemptValue: unknown;
      try {
        attemptValue = JSON.parse(row.payload_json);
      } catch {
        throw new AppHttpError(
          400,
          "A personal history record contains invalid data.",
        );
      }
      const attempt = creatorSpaceBackupAttemptSchema.safeParse(attemptValue);
      if (
        !attempt.success ||
        attempt.data.id !== row.source_id ||
        attempt.data.quizId !== row.source_quiz_id ||
        attempt.data.answers.length !== attempt.data.totalQuestions ||
        attempt.data.score > attempt.data.totalQuestions ||
        Math.round((attempt.data.score / attempt.data.totalQuestions) * 100) !==
          attempt.data.percentage
      ) {
        throw new AppHttpError(
          400,
          "A personal history record failed backup validation.",
        );
      }
    }
    const targetId = job.mode === "same_space" ? row.source_id : generateUuid();
    const targetSlug =
      row.kind === "quiz"
        ? job.mode === "same_space"
          ? row.source_slug
          : generateSlug()
        : null;

    let conflict: boolean;
    if (row.kind === "quiz") {
      const existing = await db
        .prepare("SELECT id FROM quizzes WHERE id = ?1 OR slug = ?2 LIMIT 1")
        .bind(targetId, targetSlug)
        .first<{ id: string }>();
      conflict = Boolean(existing);
    } else if (row.kind === "question") {
      const existing = await db
        .prepare("SELECT id FROM quiz_questions WHERE id = ?1 LIMIT 1")
        .bind(targetId)
        .first<{ id: string }>();
      conflict = Boolean(existing);
    } else if (row.kind === "attempt") {
      const existing = await db
        .prepare(
          "SELECT id FROM attempts WHERE id = ?1 UNION ALL SELECT id FROM play_sessions WHERE id = ?1 LIMIT 1",
        )
        .bind(targetId)
        .first<{ id: string }>();
      conflict = Boolean(existing);
    } else {
      const existing = await db
        .prepare(
          "SELECT id FROM creator_personal_attempts WHERE id = ?2 OR (space_id = ?1 AND source_attempt_id = ?2) LIMIT 1",
        )
        .bind(session.spaceId, targetId)
        .first<{ id: string }>();
      conflict = Boolean(existing);
    }

    if (conflict) {
      await db
        .prepare(
          "UPDATE creator_space_restore_jobs SET status = 'failed', updated_at = ?2 WHERE id = ?1",
        )
        .bind(restoreId, Date.now())
        .run();
      throw new AppHttpError(
        409,
        job.mode === "same_space"
          ? "A record from this backup already exists in the original Creator Space. Restore into a new Space to avoid overwriting it."
          : "A generated restore ID or quiz link collided with an existing record. Start the restore again.",
      );
    }

    updates.push(
      db
        .prepare(
          `UPDATE creator_space_restore_objects
         SET target_id = ?4, target_slug = ?5, status = 'ready'
         WHERE restore_id = ?1 AND kind = ?2 AND source_id = ?3 AND status = 'staged'`,
        )
        .bind(restoreId, row.kind, row.source_id, targetId, targetSlug),
    );
  }

  if (updates.length > 0) {
    await db.batch(updates);
  }

  const nextCursor =
    rows.length > 0
      ? Number(rows[rows.length - 1]!.sequence)
      : Number(job.preflight_cursor);
  const totalRow = await db
    .prepare(
      "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1",
    )
    .bind(restoreId)
    .first<{ total: number }>();
  const readyRow = await db
    .prepare(
      "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1 AND status = 'ready'",
    )
    .bind(restoreId)
    .first<{ total: number }>();
  const total = Number(totalRow?.total ?? 0);
  const processed = Number(readyRow?.total ?? 0);
  const complete = processed === total;
  await db
    .prepare(
      `UPDATE creator_space_restore_jobs
       SET preflight_cursor = ?2,
           status = ?3,
           updated_at = ?4
       WHERE id = ?1`,
    )
    .bind(
      restoreId,
      nextCursor,
      complete ? "preflighted" : "preflighting",
      Date.now(),
    )
    .run();

  return {
    status: complete ? "preflighted" : "preflighting",
    processed,
    total,
    nextCursor,
  };
}

const restoreParticipantSchema = z
  .object({
    id: z.string().min(1).max(128),
    playerName: z.string().min(1).max(48),
    score: z.number().int().min(0).max(10),
    totalQuestions: z.number().int().positive().max(10),
    percentage: z.number().int().min(0).max(100),
    durationSeconds: z.number().int().min(1).max(36000),
    completedAt: z.string().datetime(),
    answers: z
      .array(
        z
          .object({
            questionId: z.string().min(1).max(128),
            selectedOptionIndex: z.number().int().min(0).max(3),
          })
          .strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();

function parseStoredQuiz(raw: string) {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new AppHttpError(500, "Stored restore quiz metadata is invalid.");
  }
  const parsed = creatorSpaceBackupQuizSchema.safeParse(value);
  if (!parsed.success) {
    throw new AppHttpError(
      500,
      "Stored restore quiz metadata failed validation.",
    );
  }
  return parsed.data;
}

function validateParticipantAgainstQuiz(
  participant: z.infer<typeof creatorSpaceBackupParticipantSchema>,
  quiz: z.infer<typeof creatorSpaceBackupQuizSchema>,
): void {
  if (
    participant.totalQuestions !== quiz.questions.length ||
    participant.answers.length !== quiz.questions.length ||
    participant.score > participant.totalQuestions
  ) {
    throw new AppHttpError(
      400,
      "A participant result does not match its quiz.",
    );
  }
  const questions = new Map(
    quiz.questions.map((question) => [question.id, question]),
  );
  const seen = new Set<string>();
  let score = 0;
  for (const answer of participant.answers) {
    const question = questions.get(answer.questionId);
    if (
      !question ||
      seen.has(answer.questionId) ||
      question.correctIndex === undefined ||
      answer.selectedOptionIndex >= question.options.length
    ) {
      throw new AppHttpError(
        400,
        "A participant answer does not match its quiz.",
      );
    }
    seen.add(answer.questionId);
    if (answer.selectedOptionIndex === question.correctIndex) score += 1;
  }
  if (
    seen.size !== quiz.questions.length ||
    score !== participant.score ||
    Math.round((score / participant.totalQuestions) * 100) !==
      participant.percentage
  ) {
    throw new AppHttpError(
      400,
      "A participant score does not match its answer key.",
    );
  }
}

export async function restoreCreatorSpaceQuiz(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
  sourceQuizId: string,
): Promise<{ quizId: string; slug: string; alreadyCreated: boolean }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status !== "preflighted" && job.status !== "restoring") {
    throw new AppHttpError(
      409,
      "Complete restore preflight before creating quizzes.",
    );
  }
  const item = await db
    .prepare(
      "SELECT target_id, target_slug, payload_json, status FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'quiz' AND source_id = ?2 LIMIT 1",
    )
    .bind(restoreId, sourceQuizId)
    .first<{
      target_id: string | null;
      target_slug: string | null;
      payload_json: string | null;
      status: string;
    }>();
  if (
    !item?.target_id ||
    !item.target_slug ||
    !item.payload_json ||
    item.status !== "ready"
  ) {
    throw new AppHttpError(409, "This quiz is not ready for restoration.");
  }

  const existing = await db
    .prepare(
      "SELECT id, slug, restore_pending, restore_id FROM quizzes WHERE id = ?1 LIMIT 1",
    )
    .bind(item.target_id)
    .first<{
      id: string;
      slug: string;
      restore_pending: number;
      restore_id: string | null;
    }>();
  if (existing) {
    if (
      existing.restore_id === restoreId &&
      Number(existing.restore_pending) === 1
    ) {
      return { quizId: existing.id, slug: existing.slug, alreadyCreated: true };
    }
    throw new AppHttpError(
      409,
      "A quiz ID was occupied after preflight. No existing quiz was changed.",
    );
  }

  const quiz = parseStoredQuiz(item.payload_json);
  const questions = await db
    .prepare(
      "SELECT source_id, target_id, payload_json FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'question' AND source_quiz_id = ?2 ORDER BY sequence ASC",
    )
    .bind(restoreId, sourceQuizId)
    .all<{
      source_id: string;
      target_id: string | null;
      payload_json: string | null;
    }>();
  if ((questions.results ?? []).length !== quiz.questions.length) {
    throw new AppHttpError(
      409,
      "The restored quiz question manifest is incomplete.",
    );
  }

  const recoveryHash = await hashRecoveryCode(generateRecoveryCode());
  const now = Date.now();
  const createdAt = Date.parse(quiz.createdAt);
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO quizzes (
        id, slug, title, description, category, creator_name, cover_key, locale,
        is_public, is_closed, recovery_code_hash, recovery_failed_attempts,
        recovery_locked_until, is_locked, submission_count, created_at, updated_at,
        deleted_at, revision, restore_pending, restore_id
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
        0, 0, ?9, 0, NULL, 0, 0, ?10, ?11, NULL, 1, 1, ?12
      )`,
      )
      .bind(
        item.target_id,
        item.target_slug,
        quiz.title,
        quiz.description,
        quiz.category,
        quiz.creatorName,
        quiz.coverKey ?? null,
        quiz.locale ?? "en",
        recoveryHash,
        createdAt,
        now,
        restoreId,
      ),
  ];

  for (let index = 0; index < quiz.questions.length; index += 1) {
    const question = quiz.questions[index]!;
    const mapped = questions.results![index]!;
    if (
      !mapped.target_id ||
      !mapped.payload_json ||
      mapped.source_id !== question.id
    ) {
      throw new AppHttpError(
        409,
        "The restored quiz question mapping is inconsistent.",
      );
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO quiz_questions (
          id, quiz_id, position, prompt, options, correct_option_index, note
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
        )
        .bind(
          mapped.target_id,
          item.target_id,
          index,
          question.prompt,
          JSON.stringify(question.options),
          question.correctIndex,
          question.note ?? null,
        ),
    );
    statements.push(
      db
        .prepare(
          "UPDATE creator_space_restore_objects SET status = 'restored' WHERE restore_id = ?1 AND kind = 'question' AND source_id = ?2 AND status = 'ready'",
        )
        .bind(restoreId, question.id),
    );
  }

  statements.push(
    db
      .prepare(
        `INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at)
       VALUES (?1, ?2, 'created', ?3)`,
      )
      .bind(item.target_id, session.spaceId, now),
  );
  statements.push(
    db
      .prepare(
        "UPDATE creator_space_restore_jobs SET status = 'restoring', updated_at = ?2 WHERE id = ?1 AND status = 'preflighted'",
      )
      .bind(restoreId, now),
  );

  try {
    await db.batch(statements);
  } catch {
    throw new AppHttpError(
      409,
      "Could not create the restored quiz. The restore can be retried safely.",
    );
  }

  return {
    quizId: item.target_id,
    slug: item.target_slug,
    alreadyCreated: false,
  };
}

export async function restoreCreatorSpaceAttempts(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
  sourceQuizId: string,
  rawAttempts: unknown,
): Promise<{ restored: number; alreadyRestored: number }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status !== "restoring") {
    throw new AppHttpError(
      409,
      "Create the restored quiz before importing participant results.",
    );
  }
  const parsed = z
    .array(restoreParticipantSchema)
    .min(1)
    .max(25)
    .safeParse(rawAttempts);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      parsed.error.issues[0]?.message ?? "Invalid participant restore chunk.",
    );
  }

  const quizItem = await db
    .prepare(
      "SELECT target_id, payload_json FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'quiz' AND source_id = ?2 LIMIT 1",
    )
    .bind(restoreId, sourceQuizId)
    .first<{ target_id: string | null; payload_json: string | null }>();
  if (!quizItem?.target_id || !quizItem.payload_json) {
    throw new AppHttpError(404, "Restored quiz mapping not found.");
  }
  const quiz = parseStoredQuiz(quizItem.payload_json);
  const targetQuiz = await db
    .prepare(
      "SELECT id FROM quizzes WHERE id = ?1 AND restore_id = ?2 AND restore_pending = 1 LIMIT 1",
    )
    .bind(quizItem.target_id, restoreId)
    .first<{ id: string }>();
  if (!targetQuiz)
    throw new AppHttpError(409, "The restored quiz is not pending.");

  const questionMap = new Map<
    string,
    { targetId: string; correctIndex: number; options: string[] }
  >();
  const questionRows = await db
    .prepare(
      "SELECT source_id, target_id, payload_json FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'question' AND source_quiz_id = ?2",
    )
    .bind(restoreId, sourceQuizId)
    .all<{
      source_id: string;
      target_id: string | null;
      payload_json: string | null;
    }>();
  for (const row of questionRows.results ?? []) {
    if (!row.target_id || !row.payload_json) continue;
    const question = quiz.questions.find(
      (candidate) => candidate.id === row.source_id,
    );
    if (!question || question.correctIndex === undefined) continue;
    questionMap.set(row.source_id, {
      targetId: row.target_id,
      correctIndex: question.correctIndex,
      options: question.options,
    });
  }

  const statements: D1PreparedStatement[] = [];
  let restored = 0;
  let alreadyRestored = 0;
  const seen = new Set<string>();
  const now = Date.now();

  for (const attempt of parsed.data) {
    if (seen.has(attempt.id))
      throw new AppHttpError(
        400,
        "A participant appears more than once in this restore chunk.",
      );
    seen.add(attempt.id);
    const mapping = await db
      .prepare(
        "SELECT target_id, status FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'attempt' AND source_id = ?2 AND source_quiz_id = ?3 LIMIT 1",
      )
      .bind(restoreId, attempt.id, sourceQuizId)
      .first<{ target_id: string | null; status: string }>();
    if (!mapping?.target_id || mapping.status === "staged") {
      throw new AppHttpError(
        409,
        "A participant result is missing from the preflight manifest.",
      );
    }
    if (mapping.status === "restored") {
      alreadyRestored += 1;
      continue;
    }
    if (
      attempt.totalQuestions !== quiz.questions.length ||
      attempt.answers.length !== quiz.questions.length
    ) {
      throw new AppHttpError(
        400,
        "A participant result does not match its quiz question count.",
      );
    }

    const answerQuestionIds = new Set<string>();
    let computedScore = 0;
    const answerRows: Array<{
      targetQuestionId: string;
      selectedIndex: number;
      correct: boolean;
    }> = [];
    for (const answer of attempt.answers) {
      if (answerQuestionIds.has(answer.questionId)) {
        throw new AppHttpError(
          400,
          "A participant result contains duplicate question answers.",
        );
      }
      answerQuestionIds.add(answer.questionId);
      const question = questionMap.get(answer.questionId);
      if (!question || answer.selectedOptionIndex >= question.options.length) {
        throw new AppHttpError(
          400,
          "A participant answer does not match the restored quiz.",
        );
      }
      const correct = answer.selectedOptionIndex === question.correctIndex;
      if (correct) computedScore += 1;
      answerRows.push({
        targetQuestionId: question.targetId,
        selectedIndex: answer.selectedOptionIndex,
        correct,
      });
    }
    if (
      answerQuestionIds.size !== quiz.questions.length ||
      computedScore !== attempt.score ||
      Math.round((computedScore / attempt.totalQuestions) * 100) !==
        attempt.percentage
    ) {
      throw new AppHttpError(
        400,
        "A participant score does not match the restored answer key.",
      );
    }

    const completedAt = Date.parse(attempt.completedAt);
    const participantHash = await hashToken(
      `friendcheck-restore:${restoreId}:${attempt.id}`,
    );
    const startedAt = completedAt - attempt.durationSeconds * 1000;
    statements.push(
      db
        .prepare(
          `INSERT INTO play_sessions (
          id, quiz_id, participant_token_hash, started_at, submitted_at, restore_id
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
        )
        .bind(
          mapping.target_id,
          quizItem.target_id,
          participantHash,
          startedAt,
          completedAt,
          restoreId,
        ),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO attempts (
          id, quiz_id, participant_token_hash, player_name, score,
          total_questions, percentage, duration_seconds, completed_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
        )
        .bind(
          mapping.target_id,
          quizItem.target_id,
          participantHash,
          attempt.playerName,
          attempt.score,
          attempt.totalQuestions,
          attempt.percentage,
          attempt.durationSeconds,
          completedAt,
        ),
    );
    for (const answer of answerRows) {
      statements.push(
        db
          .prepare(
            `INSERT INTO attempt_answers (
            id, attempt_id, question_id, selected_option_index, is_correct
          ) VALUES (?1, ?2, ?3, ?4, ?5)`,
          )
          .bind(
            generateUuid(),
            mapping.target_id,
            answer.targetQuestionId,
            answer.selectedIndex,
            answer.correct ? 1 : 0,
          ),
      );
    }
    statements.push(
      db
        .prepare(
          "UPDATE creator_space_restore_objects SET status = 'restored' WHERE restore_id = ?1 AND kind = 'attempt' AND source_id = ?2 AND status = 'ready'",
        )
        .bind(restoreId, attempt.id),
    );
    restored += 1;
  }

  if (restored > 0) {
    statements.push(
      db
        .prepare(
          `UPDATE quizzes
         SET submission_count = (SELECT COUNT(*) FROM attempts WHERE quiz_id = ?1),
             is_locked = CASE WHEN (SELECT COUNT(*) FROM attempts WHERE quiz_id = ?1) > 0 THEN 1 ELSE 0 END,
             updated_at = ?2
         WHERE id = ?1 AND restore_id = ?3 AND restore_pending = 1`,
        )
        .bind(quizItem.target_id, now, restoreId),
    );
    await db.batch(statements);
  }

  return { restored, alreadyRestored };
}

export async function restoreCreatorSpacePersonalAttempts(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
  rawAttempts: unknown,
): Promise<{ restored: number; alreadyRestored: number }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status !== "restoring" && job.status !== "preflighted") {
    throw new AppHttpError(
      409,
      "Complete restore preflight before importing personal history.",
    );
  }
  if (job.status === "preflighted") {
    await db
      .prepare(
        "UPDATE creator_space_restore_jobs SET status = 'restoring', updated_at = ?2 WHERE id = ?1 AND status = 'preflighted'",
      )
      .bind(restoreId, Date.now())
      .run();
  }
  const parsed = z
    .array(creatorSpaceBackupAttemptSchema)
    .min(1)
    .max(25)
    .safeParse(rawAttempts);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      parsed.error.issues[0]?.message ??
        "Invalid personal history restore chunk.",
    );
  }
  const restorePreferences = JSON.parse(job.preferences_json) as {
    syncPersonalHistory?: boolean;
  };
  if (
    parsed.data.length > 0 &&
    restorePreferences.syncPersonalHistory !== true
  ) {
    throw new AppHttpError(
      409,
      "Personal history cannot be restored unless the backup's effective sync opt-in is enabled.",
    );
  }
  for (const attempt of parsed.data) {
    if (
      attempt.answers.length !== attempt.totalQuestions ||
      attempt.score > attempt.totalQuestions ||
      Math.round((attempt.score / attempt.totalQuestions) * 100) !==
        attempt.percentage
    ) {
      throw new AppHttpError(
        400,
        "A personal-history record contains inconsistent score or answer data.",
      );
    }
  }

  const statements: D1PreparedStatement[] = [];
  let restored = 0;
  let alreadyRestored = 0;
  const seen = new Set<string>();
  const now = Date.now();

  for (const attempt of parsed.data) {
    if (seen.has(attempt.id))
      throw new AppHttpError(
        400,
        "Personal history contains duplicate attempt IDs.",
      );
    seen.add(attempt.id);
    const mapping = await db
      .prepare(
        "SELECT target_id, status FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'personal_attempt' AND source_id = ?2 LIMIT 1",
      )
      .bind(restoreId, attempt.id)
      .first<{ target_id: string | null; status: string }>();
    if (!mapping?.target_id || mapping.status === "staged") {
      throw new AppHttpError(
        409,
        "A personal attempt is missing from the preflight manifest.",
      );
    }
    if (mapping.status === "restored") {
      alreadyRestored += 1;
      continue;
    }
    const quizMapping = await db
      .prepare(
        "SELECT target_id FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind = 'quiz' AND source_id = ?2 LIMIT 1",
      )
      .bind(restoreId, attempt.quizId)
      .first<{ target_id: string | null }>();
    const quizId = quizMapping?.target_id ?? attempt.quizId;
    const completedAt = Date.parse(attempt.completedAt);
    statements.push(
      db
        .prepare(
          `INSERT INTO creator_personal_attempts (
          id, space_id, source_attempt_id, source_device_id, quiz_id, quiz_title,
          player_name, score, total_questions, percentage, duration_seconds,
          answers_json, completed_at, imported_at, restore_id
        ) VALUES (?1, ?2, ?1, NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
        )
        .bind(
          mapping.target_id,
          session.spaceId,
          quizId,
          attempt.quizTitle,
          attempt.playerName,
          attempt.score,
          attempt.totalQuestions,
          attempt.percentage,
          attempt.durationSeconds,
          JSON.stringify(attempt.answers),
          completedAt,
          now,
          restoreId,
        ),
    );
    statements.push(
      db
        .prepare(
          "UPDATE creator_space_restore_objects SET status = 'restored' WHERE restore_id = ?1 AND kind = 'personal_attempt' AND source_id = ?2 AND status = 'ready'",
        )
        .bind(restoreId, attempt.id),
    );
    restored += 1;
  }

  if (restored > 0) await db.batch(statements);
  return { restored, alreadyRestored };
}

export async function completeCreatorSpaceRestore(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
  skipPreferences = false,
): Promise<{ completed: boolean; preferencesRestored: boolean }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status === "completed") {
    return {
      completed: true,
      preferencesRestored: Number(job.preferences_restored) === 1,
    };
  }
  if (job.status !== "restoring" && job.status !== "preflighted") {
    throw new AppHttpError(409, "The restore is not ready to complete.");
  }

  const incomplete = await db
    .prepare(
      "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1 AND kind != 'quiz' AND status != 'restored'",
    )
    .bind(restoreId)
    .first<{ total: number }>();
  if (Number(incomplete?.total ?? 0) > 0) {
    throw new AppHttpError(
      409,
      "Some backup records have not been restored yet.",
    );
  }

  const quizCounts = await db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END) AS ready
       FROM creator_space_restore_objects
       WHERE restore_id = ?1 AND kind = 'quiz'`,
    )
    .bind(restoreId)
    .first<{ total: number; ready: number | null }>();
  if (
    Number(quizCounts?.total ?? 0) !== Number(job.expected_quiz_count) ||
    Number(quizCounts?.ready ?? 0) !== Number(job.expected_quiz_count)
  ) {
    throw new AppHttpError(
      409,
      "Not all restored quizzes are ready to publish.",
    );
  }

  const pendingQuizzes = await db
    .prepare(
      "SELECT COUNT(*) AS total FROM quizzes WHERE restore_id = ?1 AND restore_pending = 1",
    )
    .bind(restoreId)
    .first<{ total: number }>();
  if (Number(pendingQuizzes?.total ?? 0) !== Number(job.expected_quiz_count)) {
    throw new AppHttpError(
      409,
      "The number of pending restored quizzes does not match the backup.",
    );
  }

  if (!skipPreferences) {
    let preferences: unknown;
    try {
      preferences = JSON.parse(job.preferences_json);
    } catch {
      throw new AppHttpError(500, "Stored restore preferences are invalid.");
    }
    const parsed = z
      .object({
        defaultCreatorName: z.string().max(48).nullable(),
        locale: z.enum(["en", "hi"]),
        defaultIsPublic: z.boolean(),
        syncPersonalHistory: z.boolean(),
      })
      .strict()
      .safeParse(preferences);
    if (!parsed.success) {
      throw new AppHttpError(
        500,
        "Stored restore preferences failed validation.",
      );
    }
    const updated = await db
      .prepare(
        `UPDATE creator_spaces
         SET default_creator_name = ?2,
             locale = ?3,
             default_is_public = ?4,
             sync_personal_history = ?5,
             revision = revision + 1,
             updated_at = ?6
         WHERE id = ?1 AND revision = ?7 AND status = 'active'`,
      )
      .bind(
        session.spaceId,
        parsed.data.defaultCreatorName,
        parsed.data.locale,
        parsed.data.defaultIsPublic ? 1 : 0,
        parsed.data.syncPersonalHistory ? 1 : 0,
        Date.now(),
        Number(job.target_space_revision),
      )
      .run();
    if (Number(updated.meta.changes ?? 0) !== 1) {
      throw new AppHttpError(
        409,
        "Creator Space preferences changed during restoration. Retry and choose to keep the current preferences.",
      );
    }
  }

  const now = Date.now();
  await db.batch([
    db
      .prepare(
        `UPDATE quizzes
       SET is_public = COALESCE((
             SELECT CAST(json_extract(o.payload_json, '$.isPublic') AS INTEGER)
             FROM creator_space_restore_objects o
             WHERE o.restore_id = ?1 AND o.kind = 'quiz' AND o.target_id = quizzes.id
           ), 0),
           is_closed = COALESCE((
             SELECT CAST(json_extract(o.payload_json, '$.isClosed') AS INTEGER)
             FROM creator_space_restore_objects o
             WHERE o.restore_id = ?1 AND o.kind = 'quiz' AND o.target_id = quizzes.id
           ), 0),
           is_locked = CASE
             WHEN (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = quizzes.id) > 0 THEN 1
             ELSE COALESCE((
               SELECT CAST(json_extract(o.payload_json, '$.isLocked') AS INTEGER)
               FROM creator_space_restore_objects o
               WHERE o.restore_id = ?1 AND o.kind = 'quiz' AND o.target_id = quizzes.id
             ), 0)
           END,
           submission_count = (SELECT COUNT(*) FROM attempts a WHERE a.quiz_id = quizzes.id),
           restore_pending = 0,
           restore_id = NULL,
           updated_at = ?2
       WHERE restore_id = ?1 AND restore_pending = 1`,
      )
      .bind(restoreId, now),
    db
      .prepare(
        "UPDATE creator_space_restore_objects SET status = 'restored' WHERE restore_id = ?1 AND kind = 'quiz' AND status = 'ready'",
      )
      .bind(restoreId),
    db
      .prepare(
        "UPDATE play_sessions SET restore_id = NULL WHERE restore_id = ?1",
      )
      .bind(restoreId),
    db
      .prepare(
        "UPDATE creator_personal_attempts SET restore_id = NULL WHERE restore_id = ?1",
      )
      .bind(restoreId),
    db
      .prepare(
        "UPDATE creator_space_restore_jobs SET status = 'completed', preferences_restored = ?3, updated_at = ?2 WHERE id = ?1 AND status IN ('preflighted', 'restoring')",
      )
      .bind(restoreId, now, skipPreferences ? 0 : 1),
    db
      .prepare(
        "DELETE FROM creator_space_restore_objects WHERE restore_id = ?1",
      )
      .bind(restoreId),
    db
      .prepare(
        "DELETE FROM creator_space_restore_manifest_chunks WHERE restore_id = ?1",
      )
      .bind(restoreId),
  ]);

  return { completed: true, preferencesRestored: !skipPreferences };
}

export async function abortCreatorSpaceRestore(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
): Promise<{ aborted: boolean }> {
  const job = await getRestoreJob(db, session, restoreId);
  if (job.status === "completed") {
    throw new AppHttpError(409, "A completed restore cannot be aborted.");
  }
  const now = Date.now();
  await db.batch([
    db
      .prepare(
        "UPDATE quizzes SET deleted_at = ?2 WHERE restore_id = ?1 AND restore_pending = 1",
      )
      .bind(restoreId, now),
    db
      .prepare(
        "DELETE FROM quizzes WHERE restore_id = ?1 AND restore_pending = 1",
      )
      .bind(restoreId),
    db
      .prepare("DELETE FROM creator_personal_attempts WHERE restore_id = ?1")
      .bind(restoreId),
    db
      .prepare("DELETE FROM creator_space_restore_jobs WHERE id = ?1")
      .bind(restoreId),
  ]);
  return { aborted: true };
}

export async function getCreatorSpaceRestoreStatus(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
): Promise<{
  status: string;
  mode: "same_space" | "clone";
  snapshotHash: string;
  expectedQuizCount: number;
  expectedQuestionCount: number;
  expectedAttemptCount: number;
  expectedPersonalAttemptCount: number;
  receivedManifestChunks: number;
  totalObjects: number;
  restoredObjects: number;
  preferencesRestored: boolean;
}> {
  const job = await getRestoreJob(db, session, restoreId);
  const [chunks, objects, restored] = await Promise.all([
    db
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_restore_manifest_chunks WHERE restore_id = ?1",
      )
      .bind(restoreId)
      .first<{ total: number }>(),
    db
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1",
      )
      .bind(restoreId)
      .first<{ total: number }>(),
    db
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_restore_objects WHERE restore_id = ?1 AND status = 'restored'",
      )
      .bind(restoreId)
      .first<{ total: number }>(),
  ]);
  return {
    status: job.status,
    mode: job.mode,
    snapshotHash: job.snapshot_hash,
    expectedQuizCount: Number(job.expected_quiz_count),
    expectedQuestionCount: Number(job.expected_question_count),
    expectedAttemptCount: Number(job.expected_attempt_count),
    expectedPersonalAttemptCount: Number(job.expected_personal_attempt_count),
    receivedManifestChunks: Number(chunks?.total ?? 0),
    totalObjects: Number(objects?.total ?? 0),
    restoredObjects: Number(restored?.total ?? 0),
    preferencesRestored: Number(job.preferences_restored) === 1,
  };
}

export async function getActiveCreatorSpaceRestore(
  db: D1Database,
  session: AuthenticatedSpaceSession,
): Promise<{
  active: {
    restoreId: string;
    status: string;
    mode: "same_space" | "clone";
    snapshotHash: string;
  } | null;
  recentCompleted: Array<{
    restoreId: string;
    mode: "same_space" | "clone";
    snapshotHash: string;
    preferencesRestored: boolean;
  }>;
}> {
  const activeRow = await db
    .prepare(
      `SELECT id
       FROM creator_space_restore_jobs
       WHERE space_id = ?1
         AND status IN ('staging', 'preflighting', 'preflighted', 'restoring')
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(session.spaceId)
    .first<{ id: string }>();
  let active: {
    restoreId: string;
    status: string;
    mode: "same_space" | "clone";
    snapshotHash: string;
  } | null = null;
  if (activeRow) {
    try {
      const job = await getRestoreJob(db, session, activeRow.id);
      active = {
        restoreId: job.id,
        status: job.status,
        mode: job.mode,
        snapshotHash: job.snapshot_hash,
      };
    } catch (error) {
      if (!(error instanceof AppHttpError) || error.status !== 410) {
        throw error;
      }
    }
  }

  const completed = await db
    .prepare(
      `SELECT id, mode, snapshot_hash, preferences_restored
       FROM creator_space_restore_jobs
       WHERE space_id = ?1 AND status = 'completed'
       ORDER BY created_at DESC
       LIMIT 50`,
    )
    .bind(session.spaceId)
    .all<{
      id: string;
      mode: "same_space" | "clone";
      snapshot_hash: string;
      preferences_restored: number;
    }>();

  return {
    active,
    recentCompleted: (completed.results ?? []).map((row) => ({
      restoreId: row.id,
      mode: row.mode,
      snapshotHash: row.snapshot_hash,
      preferencesRestored: Number(row.preferences_restored) === 1,
    })),
  };
}
