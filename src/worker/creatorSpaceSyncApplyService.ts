import { z } from "zod";
import {
  creatorSpaceBackupAttemptSchema,
  creatorSpaceBackupParticipantSchema,
  creatorSpaceBackupQuizSchema,
} from "../shared/creatorSpaceBackupSnapshot.ts";
import { generateOpaqueToken, generateUuid, hashToken } from "./crypto.ts";
import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";
import { fingerprintCreatorSpaceSyncRecord } from "./creatorSpaceSyncService.ts";
import { requireActiveCreatorSpaceSyncLease } from "./creatorSpaceSyncLeaseService.ts";

const incomingQuizSchema = creatorSpaceBackupQuizSchema.extend({
  slug: z.string().min(1).max(128),
  revision: z.number().int().positive(),
  isPublic: z.boolean(),
  isClosed: z.boolean(),
  isLocked: z.boolean(),
  updatedAt: z.string().datetime(),
});

const participantChunkSchema = z
  .array(creatorSpaceBackupParticipantSchema)
  .min(1)
  .max(25);

const personalAttemptChunkSchema = z
  .array(creatorSpaceBackupAttemptSchema)
  .min(1)
  .max(25);

type QuestionRow = {
  id: string;
  position: number;
  prompt: string;
  options: string;
  correct_option_index: number;
  note: string | null;
};

function parseDate(value: string, label: string): number {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new AppHttpError(400, `Invalid ${label} timestamp.`);
  }
  return parsed;
}

function questionFingerprintValue(question: QuestionRow) {
  return {
    id: question.id,
    position: Number(question.position),
    prompt: question.prompt,
    options: JSON.parse(question.options) as string[],
    correctIndex: Number(question.correct_option_index),
    note: question.note,
  };
}

function incomingQuizFingerprintValue(
  quiz: z.infer<typeof incomingQuizSchema>,
) {
  return {
    id: quiz.id,
    slug: quiz.slug,
    title: quiz.title,
    description: quiz.description,
    category: quiz.category,
    creatorName: quiz.creatorName,
    coverKey: quiz.coverKey ?? null,
    locale: quiz.locale ?? "en",
    isPublic: quiz.isPublic,
    isClosed: quiz.isClosed,
    isLocked: quiz.isLocked,
    revision: quiz.revision,
    createdAt: new Date(
      parseDate(quiz.createdAt, "quiz creation"),
    ).toISOString(),
    updatedAt: new Date(parseDate(quiz.updatedAt, "quiz update")).toISOString(),
    questions: quiz.questions.map((question, index) => ({
      id: question.id,
      position: index,
      prompt: question.prompt,
      options: question.options,
      correctIndex: question.correctIndex,
      note: question.note ?? null,
    })),
  };
}

export async function applyCreatorSpaceSyncQuiz(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawQuiz: unknown,
  leaseId: string,
): Promise<{
  status: "updated" | "already_present" | "production_newer" | "missing";
}> {
  await requireActiveCreatorSpaceSyncLease(db, session, leaseId);
  const parsed = incomingQuizSchema.safeParse(rawQuiz);
  if (!parsed.success) {
    throw new AppHttpError(400, "Invalid synchronized quiz record.");
  }
  const quiz = parsed.data;
  if (
    quiz.questions.some(
      (question) =>
        !Number.isInteger(question.correctIndex) ||
        (question.correctIndex ?? -1) < 0 ||
        (question.correctIndex ?? 99) >= question.options.length,
    )
  ) {
    throw new AppHttpError(
      400,
      "A synchronized quiz is missing its answer key.",
    );
  }

  const existing = await db
    .prepare(
      `SELECT q.id, q.slug, q.title, q.description, q.category, q.creator_name,
         q.cover_key, q.locale, q.is_public, q.is_closed, q.is_locked,
         q.revision, q.created_at, q.updated_at, q.deleted_at,
         q.submission_count, ownership.space_id
       FROM quizzes q
       LEFT JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
       WHERE q.id = ?1 LIMIT 1`,
    )
    .bind(quiz.id)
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
      created_at: number;
      updated_at: number;
      deleted_at: number | null;
      submission_count: number;
      space_id: string | null;
    }>();
  if (!existing) return { status: "missing" };
  if (existing.space_id !== session.spaceId) {
    throw new AppHttpError(
      409,
      "The synchronized quiz is not owned by this Creator Space.",
    );
  }
  if (
    existing.slug !== quiz.slug ||
    Number(existing.created_at) !== parseDate(quiz.createdAt, "quiz creation")
  ) {
    throw new AppHttpError(409, "The synchronized quiz identity conflicts.");
  }
  const restoringDeleted = existing.deleted_at !== null;
  if (Number(existing.revision) > quiz.revision) {
    return { status: "production_newer" };
  }

  const questionResult = await db
    .prepare(
      `SELECT id, position, prompt, options, correct_option_index, note
       FROM quiz_questions WHERE quiz_id = ?1 ORDER BY position ASC`,
    )
    .bind(quiz.id)
    .all<QuestionRow>();
  const existingQuestions = questionResult.results ?? [];
  const currentFingerprint = await fingerprintCreatorSpaceSyncRecord({
    id: existing.id,
    slug: existing.slug,
    title: existing.title,
    description: existing.description,
    category: existing.category,
    creatorName: existing.creator_name,
    coverKey: existing.cover_key,
    locale: existing.locale,
    isPublic: Boolean(existing.is_public),
    isClosed: Boolean(existing.is_closed),
    revision: Number(existing.revision),
    createdAt: new Date(Number(existing.created_at)).toISOString(),
    updatedAt: new Date(Number(existing.updated_at)).toISOString(),
    questions: existingQuestions.map(questionFingerprintValue),
  });
  const incomingFingerprint = await fingerprintCreatorSpaceSyncRecord(
    incomingQuizFingerprintValue(quiz),
  );
  if (Number(existing.revision) === quiz.revision) {
    if (currentFingerprint !== incomingFingerprint) {
      throw new AppHttpError(
        409,
        "The quiz has different content at the same revision. Manual conflict resolution is required.",
      );
    }
    return { status: "already_present" };
  }

  const questionsChanged =
    existingQuestions.length !== quiz.questions.length ||
    existingQuestions.some((question, index) => {
      const incoming = quiz.questions[index];
      return (
        !incoming ||
        question.id !== incoming.id ||
        Number(question.position) !== index ||
        question.prompt !== incoming.prompt ||
        question.options !== JSON.stringify(incoming.options) ||
        Number(question.correct_option_index) !== incoming.correctIndex ||
        question.note !== (incoming.note ?? null)
      );
    });
  if (
    questionsChanged &&
    (Number(existing.submission_count) > 0 || Number(existing.is_locked) === 1)
  ) {
    throw new AppHttpError(
      409,
      "The quiz has participant submissions or is locked; its question content cannot be replaced during synchronization.",
    );
  }

  const statements: D1PreparedStatement[] = [];
  if (questionsChanged) {
    const incomingQuestionIds = quiz.questions.map((question) => question.id);
    if (incomingQuestionIds.length !== new Set(incomingQuestionIds).size) {
      throw new AppHttpError(
        400,
        "The synchronized quiz contains duplicate question IDs.",
      );
    }
    for (const question of quiz.questions) {
      const collision = await db
        .prepare(
          "SELECT quiz_id FROM quiz_questions WHERE id = ?1 AND quiz_id != ?2 LIMIT 1",
        )
        .bind(question.id, quiz.id)
        .first<{ quiz_id: string }>();
      if (collision) {
        throw new AppHttpError(
          409,
          "A synchronized question ID belongs to another quiz.",
        );
      }
    }
    statements.push(
      db
        .prepare(
          `DELETE FROM quiz_questions
           WHERE quiz_id = ?1
             AND EXISTS (
               SELECT 1 FROM quizzes
               WHERE id = ?1 AND revision = ?2 AND deleted_at IS ?3
                 AND EXISTS (
                   SELECT 1 FROM quiz_space_ownership
                   WHERE quiz_id = ?1 AND space_id = ?4
                 )
             )`,
        )
        .bind(
          quiz.id,
          Number(existing.revision),
          existing.deleted_at,
          session.spaceId,
        ),
    );
    for (let index = 0; index < quiz.questions.length; index += 1) {
      const question = quiz.questions[index]!;
      statements.push(
        db
          .prepare(
            `INSERT INTO quiz_questions (
              id, quiz_id, position, prompt, options, correct_option_index, note
            )
            SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
            WHERE EXISTS (
              SELECT 1 FROM quizzes
              WHERE id = ?2 AND revision = ?8 AND deleted_at IS ?9
                AND EXISTS (
                  SELECT 1 FROM quiz_space_ownership
                  WHERE quiz_id = ?2 AND space_id = ?10
                )
            )`,
          )
          .bind(
            question.id,
            quiz.id,
            index,
            question.prompt,
            JSON.stringify(question.options),
            question.correctIndex,
            question.note ?? null,
            Number(existing.revision),
            existing.deleted_at,
            session.spaceId,
          ),
      );
    }
  }

  const nextRevision = restoringDeleted ? quiz.revision + 1 : quiz.revision;
  const nextPublic = restoringDeleted ? 0 : Number(quiz.isPublic);
  const nextClosed = restoringDeleted ? 1 : Number(quiz.isClosed);
  const nextLocked =
    Number(existing.is_locked) === 1 || Number(existing.submission_count) > 0
      ? 1
      : Number(quiz.isLocked);
  const nextUpdatedAt = restoringDeleted
    ? Date.now()
    : parseDate(quiz.updatedAt, "quiz update");

  statements.push(
    db
      .prepare(
        `UPDATE quizzes
         SET title = ?2, description = ?3, category = ?4, creator_name = ?5,
             cover_key = ?6, locale = ?7, is_public = ?8, is_closed = ?9,
             is_locked = ?10, revision = ?11, updated_at = ?12, deleted_at = NULL
         WHERE id = ?1 AND revision = ?13 AND deleted_at IS ?14
           AND EXISTS (
             SELECT 1 FROM quiz_space_ownership
             WHERE quiz_id = ?1 AND space_id = ?15
           )`,
      )
      .bind(
        quiz.id,
        quiz.title,
        quiz.description,
        quiz.category,
        quiz.creatorName,
        quiz.coverKey ?? null,
        quiz.locale ?? "en",
        nextPublic,
        nextClosed,
        nextLocked,
        nextRevision,
        nextUpdatedAt,
        Number(existing.revision),
        existing.deleted_at,
        session.spaceId,
      ),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch {
    throw new AppHttpError(
      409,
      "The quiz changed during synchronization or its updated questions conflict with existing data.",
    );
  }
  if (Number(results[results.length - 1]?.meta?.changes ?? 0) !== 1) {
    throw new AppHttpError(
      409,
      "The quiz revision changed during synchronization. Retry with fresh production state.",
    );
  }
  return { status: "updated" };
}

export async function lockCreatorSpaceSyncQuiz(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawQuizId: unknown,
  rawExpectedRevision: unknown,
  leaseId: string,
): Promise<{ status: "locked" | "already_locked" }> {
  await requireActiveCreatorSpaceSyncLease(db, session, leaseId);
  const quizId = z.string().min(1).max(128).parse(rawQuizId);
  const expectedRevision = z
    .number()
    .int()
    .positive()
    .parse(rawExpectedRevision);
  const quiz = await db
    .prepare(
      `SELECT q.revision, q.is_locked, q.deleted_at
       FROM quizzes q
       INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
       WHERE q.id = ?1 AND ownership.space_id = ?2 LIMIT 1`,
    )
    .bind(quizId, session.spaceId)
    .first<{
      revision: number;
      is_locked: number;
      deleted_at: number | null;
    }>();
  if (!quiz) {
    throw new AppHttpError(
      404,
      "The quiz was not found in this Creator Space.",
    );
  }
  if (quiz.deleted_at !== null) {
    throw new AppHttpError(409, "A deleted quiz cannot be locked by sync.");
  }
  if (Number(quiz.revision) !== expectedRevision) {
    throw new AppHttpError(
      409,
      "The quiz revision changed before its lock state could be synchronized.",
    );
  }
  if (Number(quiz.is_locked) === 1) return { status: "already_locked" };

  const updated = await db
    .prepare(
      `UPDATE quizzes SET is_locked = 1
       WHERE id = ?1 AND revision = ?2 AND is_locked = 0
         AND deleted_at IS NULL
         AND EXISTS (
           SELECT 1 FROM quiz_space_ownership
           WHERE quiz_id = ?1 AND space_id = ?3
         )`,
    )
    .bind(quizId, expectedRevision, session.spaceId)
    .run();
  if (Number(updated.meta.changes ?? 0) !== 1) {
    throw new AppHttpError(
      409,
      "The quiz changed while its lock state was being synchronized.",
    );
  }
  return { status: "locked" };
}

export async function applyCreatorSpaceSyncParticipants(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawQuizId: unknown,
  rawParticipants: unknown,
  leaseId: string,
): Promise<{ inserted: number; alreadyPresent: number }> {
  await requireActiveCreatorSpaceSyncLease(db, session, leaseId);
  const quizId = z.string().min(1).max(128).parse(rawQuizId);
  const parsed = participantChunkSchema.safeParse(rawParticipants);
  if (!parsed.success) {
    throw new AppHttpError(400, "Invalid participant synchronization chunk.");
  }

  const quiz = await db
    .prepare(
      `SELECT q.id, q.revision, q.is_closed, q.is_locked,
         q.submission_count, q.deleted_at, q.restore_pending, ownership.space_id
       FROM quizzes q
       INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
       WHERE q.id = ?1 LIMIT 1`,
    )
    .bind(quizId)
    .first<{
      id: string;
      revision: number;
      is_closed: number;
      is_locked: number;
      submission_count: number;
      deleted_at: number | null;
      restore_pending: number;
      space_id: string;
    }>();
  if (!quiz || quiz.space_id !== session.spaceId) {
    throw new AppHttpError(
      404,
      "The synchronized quiz was not found in this Creator Space.",
    );
  }
  if (quiz.deleted_at !== null || Number(quiz.restore_pending) === 1) {
    throw new AppHttpError(
      409,
      "Participant results cannot be synchronized to a deleted or pending quiz.",
    );
  }

  const questionsResult = await db
    .prepare(
      `SELECT id, prompt, options, correct_option_index
       FROM quiz_questions WHERE quiz_id = ?1 ORDER BY position ASC`,
    )
    .bind(quizId)
    .all<{
      id: string;
      prompt: string;
      options: string;
      correct_option_index: number;
    }>();
  const questions = questionsResult.results ?? [];
  const questionMap = new Map(
    questions.map(
      (question) =>
        [
          question.id,
          {
            options: JSON.parse(question.options) as string[],
            correctIndex: Number(question.correct_option_index),
          },
        ] as const,
    ),
  );

  const participantIds = new Set<string>();
  for (const participant of parsed.data) {
    if (participantIds.has(participant.attemptId)) {
      throw new AppHttpError(
        400,
        "A participant synchronization chunk contains duplicate IDs.",
      );
    }
    participantIds.add(participant.attemptId);
  }

  const statements: D1PreparedStatement[] = [];
  let inserted = 0;
  let alreadyPresent = 0;

  for (const participant of parsed.data) {
    if (
      participant.answers.length !== questions.length ||
      participant.totalQuestions !== questions.length
    ) {
      throw new AppHttpError(
        400,
        "A participant result does not match its quiz.",
      );
    }
    const seen = new Set<string>();
    let score = 0;
    for (const answer of participant.answers) {
      const question = questionMap.get(answer.questionId);
      if (
        !question ||
        seen.has(answer.questionId) ||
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
      seen.size !== questions.length ||
      score !== participant.score ||
      Math.round((score / participant.totalQuestions) * 100) !==
        participant.percentage
    ) {
      throw new AppHttpError(
        400,
        "A participant score does not match its answer key.",
      );
    }

    const existing = await db
      .prepare(
        `SELECT id, quiz_id, player_name, score, total_questions, percentage,
           duration_seconds, completed_at
         FROM attempts WHERE id = ?1 LIMIT 1`,
      )
      .bind(participant.attemptId)
      .first<{
        id: string;
        quiz_id: string;
        player_name: string;
        score: number;
        total_questions: number;
        percentage: number;
        duration_seconds: number;
        completed_at: number;
      }>();
    if (existing) {
      if (existing.quiz_id !== quizId) {
        throw new AppHttpError(
          409,
          "A participant result ID belongs to another quiz.",
        );
      }
      const answerRows = await db
        .prepare(
          `SELECT question_id, selected_option_index, is_correct
           FROM attempt_answers WHERE attempt_id = ?1 ORDER BY question_id ASC`,
        )
        .bind(participant.attemptId)
        .all<{
          question_id: string;
          selected_option_index: number;
          is_correct: number;
        }>();
      const currentFingerprint = await fingerprintCreatorSpaceSyncRecord({
        id: existing.id,
        quizId: existing.quiz_id,
        playerName: existing.player_name,
        score: Number(existing.score),
        totalQuestions: Number(existing.total_questions),
        percentage: Number(existing.percentage),
        durationSeconds: Number(existing.duration_seconds),
        completedAt: Number(existing.completed_at),
        answers: (answerRows.results ?? []).map((answer) => ({
          questionId: answer.question_id,
          selectedOptionIndex: Number(answer.selected_option_index),
          isCorrect: Boolean(answer.is_correct),
        })),
      });
      const incomingFingerprint = await fingerprintCreatorSpaceSyncRecord({
        id: participant.attemptId,
        quizId,
        playerName: participant.playerName,
        score: participant.score,
        totalQuestions: participant.totalQuestions,
        percentage: participant.percentage,
        durationSeconds: Math.max(1, participant.durationSeconds),
        completedAt: parseDate(participant.completedAt, "participant"),
        answers: [...participant.answers]
          .sort((left, right) =>
            left.questionId.localeCompare(right.questionId),
          )
          .map((answer) => ({
            questionId: answer.questionId,
            selectedOptionIndex: answer.selectedOptionIndex,
            isCorrect:
              answer.selectedOptionIndex ===
              questionMap.get(answer.questionId)!.correctIndex,
          })),
      });
      if (currentFingerprint !== incomingFingerprint) {
        throw new AppHttpError(
          409,
          "A participant result ID has different content on the two sides.",
        );
      }
      alreadyPresent += 1;
      continue;
    }

    const tokenHash = await hashToken(generateOpaqueToken());
    const completedAt = parseDate(participant.completedAt, "participant");
    const durationSeconds = Math.max(1, participant.durationSeconds);
    const startedAt = Math.max(1, completedAt - durationSeconds * 1000);
    const playSessionId = generateUuid();
    statements.push(
      db
        .prepare(
          `INSERT INTO play_sessions (
            id, quiz_id, participant_token_hash, started_at, submitted_at, restore_id
          )
          SELECT ?1, ?2, ?3, ?4, ?5, NULL
          WHERE EXISTS (
            SELECT 1 FROM quizzes
            WHERE id = ?2 AND revision = ?6
              AND deleted_at IS NULL AND restore_pending = 0
              AND EXISTS (
                SELECT 1 FROM quiz_space_ownership
                WHERE quiz_id = ?2 AND space_id = ?7
              )
          )`,
        )
        .bind(
          playSessionId,
          quizId,
          tokenHash,
          startedAt,
          completedAt,
          Number(quiz.revision),
          session.spaceId,
        ),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO attempts (
            id, quiz_id, participant_token_hash, player_name, score,
            total_questions, percentage, duration_seconds, completed_at
          )
          SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
          WHERE EXISTS (
            SELECT 1 FROM quizzes
            WHERE id = ?2 AND revision = ?10
              AND deleted_at IS NULL AND restore_pending = 0
              AND EXISTS (
                SELECT 1 FROM quiz_space_ownership
                WHERE quiz_id = ?2 AND space_id = ?11
              )
          )`,
        )
        .bind(
          participant.attemptId,
          quizId,
          tokenHash,
          participant.playerName,
          participant.score,
          participant.totalQuestions,
          participant.percentage,
          durationSeconds,
          completedAt,
          Number(quiz.revision),
          session.spaceId,
        ),
    );
    for (const answer of participant.answers) {
      statements.push(
        db
          .prepare(
            `INSERT INTO attempt_answers (
              id, attempt_id, question_id, selected_option_index, is_correct
            )
            SELECT ?1, ?2, ?3, ?4, ?5
            WHERE EXISTS (
              SELECT 1 FROM quizzes
              WHERE id = ?6 AND revision = ?7
                AND deleted_at IS NULL AND restore_pending = 0
                AND EXISTS (
                  SELECT 1 FROM quiz_space_ownership
                  WHERE quiz_id = ?6 AND space_id = ?8
                )
            )`,
          )
          .bind(
            generateUuid(),
            participant.attemptId,
            answer.questionId,
            answer.selectedOptionIndex,
            Number(
              answer.selectedOptionIndex ===
                questionMap.get(answer.questionId)!.correctIndex,
            ),
            quizId,
            Number(quiz.revision),
            session.spaceId,
          ),
      );
    }
    inserted += 1;
  }

  if (inserted > 0 && Number(quiz.is_closed) === 1) {
    statements.unshift(
      db
        .prepare(
          `UPDATE quizzes SET is_closed = 0
           WHERE id = ?1 AND revision = ?2
             AND deleted_at IS NULL AND restore_pending = 0
             AND EXISTS (
               SELECT 1 FROM quiz_space_ownership
               WHERE quiz_id = ?1 AND space_id = ?3
             )`,
        )
        .bind(quizId, Number(quiz.revision), session.spaceId),
    );
  }
  if (inserted === 0) {
    const latest = await db
      .prepare(
        `SELECT q.revision, q.deleted_at, q.restore_pending
         FROM quizzes q
         INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
         WHERE q.id = ?1 AND ownership.space_id = ?2 LIMIT 1`,
      )
      .bind(quizId, session.spaceId)
      .first<{
        revision: number;
        deleted_at: number | null;
        restore_pending: number;
      }>();
    if (
      !latest ||
      Number(latest.revision) !== Number(quiz.revision) ||
      latest.deleted_at !== null ||
      Number(latest.restore_pending) === 1
    ) {
      throw new AppHttpError(
        409,
        "The quiz revision changed during participant synchronization. Retry with fresh production state.",
      );
    }
    return { inserted, alreadyPresent };
  }

  statements.push(
    db
      .prepare(
        `UPDATE quizzes
         SET submission_count = submission_count + ?2,
             is_locked = 1,
             is_closed = ?3
         WHERE id = ?1 AND revision = ?4
           AND deleted_at IS NULL AND restore_pending = 0`,
      )
      .bind(quizId, inserted, Number(quiz.is_closed), Number(quiz.revision)),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch {
    throw new AppHttpError(
      409,
      "Participant results changed or conflicted during synchronization. Retry after refreshing sync state.",
    );
  }
  if (Number(results[results.length - 1]?.meta?.changes ?? 0) !== 1) {
    throw new AppHttpError(
      409,
      "The quiz revision changed during participant synchronization. Retry with fresh production state.",
    );
  }

  return { inserted, alreadyPresent };
}

export async function applyCreatorSpaceSyncPersonalAttempts(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawAttempts: unknown,
  leaseId: string,
): Promise<{ inserted: number; alreadyPresent: number }> {
  await requireActiveCreatorSpaceSyncLease(db, session, leaseId);
  const parsed = personalAttemptChunkSchema.safeParse(rawAttempts);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      "Invalid personal-history synchronization chunk.",
    );
  }
  const space = await db
    .prepare(
      "SELECT sync_personal_history FROM creator_spaces WHERE id = ?1 AND status = 'active' LIMIT 1",
    )
    .bind(session.spaceId)
    .first<{ sync_personal_history: number }>();
  if (!space || Number(space.sync_personal_history) !== 1) {
    throw new AppHttpError(
      409,
      "Personal-history synchronization is disabled in this Creator Space.",
    );
  }

  const attemptIds = new Set<string>();
  for (const attempt of parsed.data) {
    if (
      attempt.answers.length !== attempt.totalQuestions ||
      attempt.score > attempt.totalQuestions ||
      Math.round((attempt.score / attempt.totalQuestions) * 100) !==
        attempt.percentage ||
      attempt.answers.some((answer) => answer < 0 || answer > 3)
    ) {
      throw new AppHttpError(
        400,
        "A personal-history record contains inconsistent score or answer data.",
      );
    }
    if (attemptIds.has(attempt.id)) {
      throw new AppHttpError(
        400,
        "A personal-history synchronization chunk contains duplicate IDs.",
      );
    }
    attemptIds.add(attempt.id);
  }

  const statements: D1PreparedStatement[] = [];
  let inserted = 0;
  let alreadyPresent = 0;
  for (const attempt of parsed.data) {
    const existing = await db
      .prepare(
        `SELECT id, source_attempt_id, quiz_id, quiz_title, player_name, score,
           total_questions, percentage, duration_seconds, answers_json, completed_at
         FROM creator_personal_attempts
         WHERE id = ?1 OR (space_id = ?2 AND source_attempt_id = ?3)
         LIMIT 1`,
      )
      .bind(attempt.id, session.spaceId, attempt.id)
      .first<{
        id: string;
        space_id: string;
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
    const incomingValue = {
      id: attempt.id,
      quizId: attempt.quizId,
      quizTitle: attempt.quizTitle,
      playerName: attempt.playerName,
      score: attempt.score,
      totalQuestions: attempt.totalQuestions,
      percentage: attempt.percentage,
      durationSeconds: attempt.durationSeconds,
      answers: attempt.answers,
      completedAt: parseDate(attempt.completedAt, "personal-history"),
    };
    if (existing) {
      if (existing.space_id !== session.spaceId) {
        throw new AppHttpError(
          409,
          "A personal-history record ID belongs to another Creator Space.",
        );
      }
      const currentFingerprint = await fingerprintCreatorSpaceSyncRecord({
        id: existing.id,
        quizId: existing.quiz_id,
        quizTitle: existing.quiz_title,
        playerName: existing.player_name,
        score: Number(existing.score),
        totalQuestions: Number(existing.total_questions),
        percentage: Number(existing.percentage),
        durationSeconds: Number(existing.duration_seconds),
        answers: JSON.parse(existing.answers_json) as unknown,
        completedAt: Number(existing.completed_at),
      });
      const incomingFingerprint =
        await fingerprintCreatorSpaceSyncRecord(incomingValue);
      if (currentFingerprint !== incomingFingerprint) {
        throw new AppHttpError(
          409,
          "A personal-history record ID has different content on the two sides.",
        );
      }
      alreadyPresent += 1;
      continue;
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO creator_personal_attempts (
            id, space_id, source_attempt_id, source_device_id, quiz_id, quiz_title,
            player_name, score, total_questions, percentage, duration_seconds,
            answers_json, completed_at, imported_at, restore_id
          )
          SELECT ?1, ?2, ?1, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, NULL
          WHERE EXISTS (
            SELECT 1 FROM creator_spaces
            WHERE id = ?2 AND status = 'active' AND sync_personal_history = 1
          )`,
        )
        .bind(
          attempt.id,
          session.spaceId,
          session.deviceId,
          attempt.quizId,
          attempt.quizTitle,
          attempt.playerName,
          attempt.score,
          attempt.totalQuestions,
          attempt.percentage,
          attempt.durationSeconds,
          JSON.stringify(attempt.answers),
          incomingValue.completedAt,
          Date.now(),
        ),
    );
    inserted += 1;
  }
  if (statements.length > 0) {
    let results: D1Result[];
    try {
      results = await db.batch(statements);
    } catch {
      throw new AppHttpError(
        409,
        "Personal-history records changed or conflicted during synchronization.",
      );
    }
    const applied = results.reduce(
      (total, result) => total + Number(result.meta?.changes ?? 0),
      0,
    );
    if (applied !== inserted) {
      throw new AppHttpError(
        409,
        "Personal-history synchronization was disabled or changed during import. Retry with fresh production state.",
      );
    }
  }
  return { inserted, alreadyPresent };
}

export async function applyCreatorSpaceSyncPreferences(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  raw: unknown,
  leaseId: string,
): Promise<{ status: "updated" | "already_present" | "production_newer" }> {
  await requireActiveCreatorSpaceSyncLease(db, session, leaseId);
  const parsed = z
    .object({
      revision: z.number().int().positive(),
      defaultCreatorName: z.string().max(32).nullable(),
      locale: z.enum(["en", "hi"]),
      defaultIsPublic: z.boolean(),
      syncPersonalHistory: z.boolean(),
    })
    .strict()
    .safeParse(raw);
  if (!parsed.success) {
    throw new AppHttpError(
      400,
      "Invalid Creator Space preference sync record.",
    );
  }
  const incoming = parsed.data;
  const current = await db
    .prepare(
      `SELECT revision, default_creator_name, locale, default_is_public,
         sync_personal_history
       FROM creator_spaces WHERE id = ?1 AND status = 'active' LIMIT 1`,
    )
    .bind(session.spaceId)
    .first<{
      revision: number;
      default_creator_name: string | null;
      locale: "en" | "hi";
      default_is_public: number;
      sync_personal_history: number;
    }>();
  if (!current) throw new AppHttpError(404, "Creator Space not found.");
  if (Number(current.revision) > incoming.revision) {
    return { status: "production_newer" };
  }
  const currentFingerprint = await fingerprintCreatorSpaceSyncRecord({
    defaultCreatorName: current.default_creator_name,
    locale: current.locale,
    defaultIsPublic: Boolean(current.default_is_public),
    syncPersonalHistory: Number(current.sync_personal_history) === 1,
  });
  const incomingFingerprint = await fingerprintCreatorSpaceSyncRecord({
    defaultCreatorName: incoming.defaultCreatorName,
    locale: incoming.locale,
    defaultIsPublic: incoming.defaultIsPublic,
    syncPersonalHistory: incoming.syncPersonalHistory,
  });
  if (Number(current.revision) === incoming.revision) {
    if (currentFingerprint !== incomingFingerprint) {
      throw new AppHttpError(
        409,
        "Creator Space preferences have different content at the same revision.",
      );
    }
    return { status: "already_present" };
  }
  const result = await db
    .prepare(
      `UPDATE creator_spaces
       SET revision = ?2, default_creator_name = ?3, locale = ?4,
           default_is_public = ?5, sync_personal_history = ?6, updated_at = ?7
       WHERE id = ?1 AND revision = ?8 AND status = 'active'`,
    )
    .bind(
      session.spaceId,
      incoming.revision,
      incoming.defaultCreatorName,
      incoming.locale,
      Number(incoming.defaultIsPublic),
      Number(incoming.syncPersonalHistory),
      Date.now(),
      Number(current.revision),
    )
    .run();
  if (Number(result.meta?.changes ?? 0) !== 1) {
    throw new AppHttpError(
      409,
      "Creator Space preferences changed during synchronization.",
    );
  }
  return { status: "updated" };
}
