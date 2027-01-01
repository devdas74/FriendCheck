import { z } from "zod";
import { creatorSpaceBackupQuizSchema } from "../shared/creatorSpaceBackupSnapshot.ts";
import { generateSlug, generateUuid, hashToken } from "./crypto.ts";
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
    })
    .strict(),
  z
    .object({
      kind: z.literal("personal_attempt"),
      id: z.string().min(1).max(128),
      quizId: z.string().min(1).max(128).optional(),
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
         target_space_revision, preferences_json, preflight_cursor, expires_at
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
      preferences_json: string;
      preflight_cursor: number;
      expires_at: number;
    }>();

  if (!job) throw new AppHttpError(404, "Backup restore session not found.");
  if (Number(job.expires_at) <= Date.now()) {
    await db
      .prepare(
        "UPDATE creator_space_restore_jobs SET status = 'failed', updated_at = ?2 WHERE id = ?1 AND status != 'completed'",
      )
      .bind(restoreId, Date.now())
      .run();
    throw new AppHttpError(
      410,
      "This restore session expired. Start the restore again.",
    );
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
    input.sourceSpaceId.length > 128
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
          target_space_revision, preferences_json, preflight_cursor, created_at, updated_at, expires_at
        ) VALUES (?1, ?2, ?3, ?4, 'staging', ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, ?12, ?12, ?13)`,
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
  const parsed = z.array(manifestItemSchema).max(25).safeParse(rawItems);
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
            restore_id, kind, source_id, source_quiz_id, status
          ) VALUES (?1, 'attempt', ?2, ?3, 'staged')`,
          )
          .bind(restoreId, item.id, item.sourceQuizId),
      );
    } else {
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_restore_objects (
            restore_id, kind, source_id, source_quiz_id, status
          ) VALUES (?1, 'personal_attempt', ?2, ?3, 'staged')`,
          )
          .bind(restoreId, item.id, item.quizId ?? null),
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
      `SELECT sequence, kind, source_id, source_slug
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
      source_slug: string | null;
    }>();

  const rows = results ?? [];
  const updates: D1PreparedStatement[] = [];
  for (const row of rows) {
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
          "SELECT id FROM creator_personal_attempts WHERE space_id = ?1 AND source_attempt_id = ?2 LIMIT 1",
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
