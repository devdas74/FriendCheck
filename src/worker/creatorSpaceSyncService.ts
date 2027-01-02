import { z } from "zod";
import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";

const syncCursorSchema = z
  .object({
    participantAfterId: z.string().max(128).optional(),
    personalAfterSequence: z.number().int().min(0).optional(),
    pageSize: z.number().int().min(1).max(250).optional(),
  })
  .strict();

const tombstoneAckSchema = z
  .array(
    z
      .object({
        quizId: z.string().min(1).max(128),
        revision: z.number().int().positive(),
      })
      .strict(),
  )
  .max(100);

type SyncQuizRow = {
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
};

type SyncQuestionRow = {
  id: string;
  quiz_id: string;
  position: number;
  prompt: string;
  options: string;
  correct_option_index: number;
  note: string | null;
};

type SyncAttemptRow = {
  id: string;
  quiz_id: string;
  player_name: string;
  score: number;
  total_questions: number;
  percentage: number;
  duration_seconds: number;
  completed_at: number;
};

type SyncAnswerRow = {
  attempt_id: string;
  question_id: string;
  selected_option_index: number;
  is_correct: number;
};

type SyncPersonalAttemptRow = {
  sequence: number;
  id: string;
  quiz_id: string;
  quiz_title: string;
  player_name: string;
  score: number;
  total_questions: number;
  percentage: number;
  duration_seconds: number;
  answers_json: string;
  completed_at: number;
};

export async function fingerprintCreatorSpaceSyncRecord(
  value: unknown,
): Promise<string> {
  const bytes = new TextEncoder().encode(stableStringify(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function getCreatorSpaceSyncState(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawCursor: unknown,
): Promise<{
  space: {
    id: string;
    revision: number;
    preferences: {
      defaultCreatorName: string | null;
      locale: "en" | "hi";
      defaultIsPublic: boolean;
      syncPersonalHistory: boolean;
    };
  };
  quizzes: Array<{
    id: string;
    slug: string;
    revision: number;
    updatedAt: string;
    fingerprint: string;
  }>;
  tombstones: Array<{
    quizId: string;
    slug: string;
    revision: number;
    deletedAt: string;
    driveSyncedAt: string | null;
  }>;
  participants: Array<{
    id: string;
    quizId: string;
    completedAt: string;
    fingerprint: string;
  }>;
  personalAttempts: Array<{
    sequence: number;
    id: string;
    quizId: string;
    completedAt: string;
    fingerprint: string;
  }>;
  nextParticipantAfterId: string | null;
  nextPersonalAfterSequence: number | null;
  hasMoreParticipants: boolean;
  hasMorePersonalAttempts: boolean;
}> {
  const parsed = syncCursorSchema.safeParse(rawCursor);
  if (!parsed.success) {
    throw new AppHttpError(400, "Invalid Creator Space sync cursor.");
  }
  const pageSize = parsed.data.pageSize ?? 100;

  const space = await db
    .prepare(
      `SELECT id, revision, default_creator_name, locale,
         default_is_public, sync_personal_history
       FROM creator_spaces
       WHERE id = ?1 AND status = 'active'
       LIMIT 1`,
    )
    .bind(session.spaceId)
    .first<{
      id: string;
      revision: number;
      default_creator_name: string | null;
      locale: "en" | "hi";
      default_is_public: number;
      sync_personal_history: number;
    }>();
  if (!space) throw new AppHttpError(404, "Creator Space not found.");

  const [quizResult, tombstoneResult] = await Promise.all([
    db
      .prepare(
        `SELECT q.id, q.slug, q.title, q.description, q.category,
           q.creator_name, q.cover_key, q.locale, q.is_public, q.is_closed,
           q.is_locked, q.revision, q.created_at, q.updated_at
         FROM quizzes q
         INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
         WHERE ownership.space_id = ?1
           AND q.deleted_at IS NULL
           AND q.restore_pending = 0
         ORDER BY q.id ASC`,
      )
      .bind(session.spaceId)
      .all<SyncQuizRow>(),
    db
      .prepare(
        `SELECT quiz_id, slug, revision, deleted_at, drive_synced_at
         FROM creator_space_sync_tombstones
         WHERE space_id = ?1
         ORDER BY quiz_id ASC`,
      )
      .bind(session.spaceId)
      .all<{
        quiz_id: string;
        slug: string;
        revision: number;
        deleted_at: number;
        drive_synced_at: number | null;
      }>(),
  ]);

  const quizRows = quizResult.results ?? [];
  const questionsByQuiz = new Map<string, SyncQuestionRow[]>();
  if (quizRows.length > 0) {
    const questions = await db
      .prepare(
        `SELECT qq.id, qq.quiz_id, qq.position, qq.prompt, qq.options,
           qq.correct_option_index, qq.note
         FROM quiz_questions qq
         INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = qq.quiz_id
         WHERE ownership.space_id = ?1
         ORDER BY qq.quiz_id ASC, qq.position ASC`,
      )
      .bind(session.spaceId)
      .all<SyncQuestionRow>();
    for (const question of questions.results ?? []) {
      const rows = questionsByQuiz.get(question.quiz_id) ?? [];
      rows.push(question);
      questionsByQuiz.set(question.quiz_id, rows);
    }
  }

  const quizzes = await Promise.all(
    quizRows.map(async (quiz) => {
      const questions = (questionsByQuiz.get(quiz.id) ?? []).map(
        (question) => ({
          id: question.id,
          position: Number(question.position),
          prompt: question.prompt,
          options: JSON.parse(question.options) as string[],
          correctIndex: Number(question.correct_option_index),
          note: question.note,
        }),
      );
      return {
        id: quiz.id,
        slug: quiz.slug,
        revision: Number(quiz.revision),
        isLocked: Boolean(quiz.is_locked),
        updatedAt: new Date(Number(quiz.updated_at)).toISOString(),
        fingerprint: await fingerprintCreatorSpaceSyncRecord({
          id: quiz.id,
          slug: quiz.slug,
          title: quiz.title,
          description: quiz.description,
          category: quiz.category,
          creatorName: quiz.creator_name,
          coverKey: quiz.cover_key,
          locale: quiz.locale,
          isPublic: Boolean(quiz.is_public),
          isClosed: Boolean(quiz.is_closed),
          isLocked: Boolean(quiz.is_locked),
          revision: Number(quiz.revision),
          createdAt: new Date(Number(quiz.created_at)).toISOString(),
          updatedAt: new Date(Number(quiz.updated_at)).toISOString(),
          questions,
        }),
      };
    }),
  );

  const participantRows = await db
    .prepare(
      `SELECT a.id, a.quiz_id, a.player_name, a.score, a.total_questions,
         a.percentage, a.duration_seconds, a.completed_at
       FROM attempts a
       INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = a.quiz_id
       WHERE ownership.space_id = ?1
         AND (?2 = '' OR a.id > ?2)
       ORDER BY a.id ASC
       LIMIT ?3`,
    )
    .bind(session.spaceId, parsed.data.participantAfterId ?? "", pageSize + 1)
    .all<SyncAttemptRow>();
  const participantPage = participantRows.results ?? [];
  const hasMoreParticipants = participantPage.length > pageSize;
  const selectedParticipants = participantPage.slice(0, pageSize);
  const answersByAttempt = new Map<string, SyncAnswerRow[]>();
  if (selectedParticipants.length > 0) {
    const placeholders = selectedParticipants.map(() => "?").join(",");
    const answers = await db
      .prepare(
        `SELECT aa.attempt_id, aa.question_id, aa.selected_option_index, aa.is_correct
         FROM attempt_answers aa
         WHERE aa.attempt_id IN (${placeholders})
         ORDER BY aa.attempt_id ASC, aa.question_id ASC`,
      )
      .bind(...selectedParticipants.map((attempt) => attempt.id))
      .all<SyncAnswerRow>();
    for (const answer of answers.results ?? []) {
      const rows = answersByAttempt.get(answer.attempt_id) ?? [];
      rows.push(answer);
      answersByAttempt.set(answer.attempt_id, rows);
    }
  }
  const participants = await Promise.all(
    selectedParticipants.map(async (attempt) => ({
      id: attempt.id,
      quizId: attempt.quiz_id,
      completedAt: new Date(Number(attempt.completed_at)).toISOString(),
      fingerprint: await fingerprintCreatorSpaceSyncRecord({
        id: attempt.id,
        quizId: attempt.quiz_id,
        playerName: attempt.player_name,
        score: Number(attempt.score),
        totalQuestions: Number(attempt.total_questions),
        percentage: Number(attempt.percentage),
        durationSeconds: Number(attempt.duration_seconds),
        completedAt: Number(attempt.completed_at),
        answers: (answersByAttempt.get(attempt.id) ?? []).map((answer) => ({
          questionId: answer.question_id,
          selectedOptionIndex: Number(answer.selected_option_index),
          isCorrect: Boolean(answer.is_correct),
        })),
      }),
    })),
  );

  let personalAttempts: Array<{
    sequence: number;
    id: string;
    quizId: string;
    completedAt: string;
    fingerprint: string;
  }> = [];
  let hasMorePersonalAttempts = false;
  if (Number(space.sync_personal_history) === 1) {
    const personalResult = await db
      .prepare(
        `SELECT sequence, id, quiz_id, quiz_title, player_name, score,
           total_questions, percentage, duration_seconds, answers_json, completed_at
         FROM creator_personal_attempts
         WHERE space_id = ?1 AND sequence > ?2
         ORDER BY sequence ASC
         LIMIT ?3`,
      )
      .bind(
        session.spaceId,
        parsed.data.personalAfterSequence ?? 0,
        pageSize + 1,
      )
      .all<SyncPersonalAttemptRow>();
    const page = personalResult.results ?? [];
    hasMorePersonalAttempts = page.length > pageSize;
    personalAttempts = await Promise.all(
      page.slice(0, pageSize).map(async (attempt) => ({
        sequence: Number(attempt.sequence),
        id: attempt.id,
        quizId: attempt.quiz_id,
        completedAt: new Date(Number(attempt.completed_at)).toISOString(),
        fingerprint: await fingerprintCreatorSpaceSyncRecord({
          id: attempt.id,
          quizId: attempt.quiz_id,
          quizTitle: attempt.quiz_title,
          playerName: attempt.player_name,
          score: Number(attempt.score),
          totalQuestions: Number(attempt.total_questions),
          percentage: Number(attempt.percentage),
          durationSeconds: Number(attempt.duration_seconds),
          answers: JSON.parse(attempt.answers_json) as unknown,
          completedAt: Number(attempt.completed_at),
        }),
      })),
    );
  }

  const tombstones = (tombstoneResult.results ?? []).map((row) => ({
    quizId: row.quiz_id,
    slug: row.slug,
    revision: Number(row.revision),
    deletedAt: new Date(Number(row.deleted_at)).toISOString(),
    driveSyncedAt:
      row.drive_synced_at === null
        ? null
        : new Date(Number(row.drive_synced_at)).toISOString(),
  }));

  return {
    space: {
      id: space.id,
      revision: Number(space.revision),
      preferences: {
        defaultCreatorName: space.default_creator_name,
        locale: space.locale,
        defaultIsPublic: Boolean(space.default_is_public),
        syncPersonalHistory: Number(space.sync_personal_history) === 1,
      },
    },
    quizzes,
    tombstones,
    participants,
    personalAttempts,
    nextParticipantAfterId:
      hasMoreParticipants && selectedParticipants.length > 0
        ? selectedParticipants[selectedParticipants.length - 1]!.id
        : null,
    nextPersonalAfterSequence:
      hasMorePersonalAttempts && personalAttempts.length > 0
        ? personalAttempts[personalAttempts.length - 1]!.sequence
        : null,
    hasMoreParticipants,
    hasMorePersonalAttempts,
  };
}

export async function acknowledgeCreatorSpaceDriveTombstones(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawItems: unknown,
): Promise<{ acknowledged: number }> {
  const parsed = tombstoneAckSchema.safeParse(rawItems);
  if (!parsed.success) {
    throw new AppHttpError(400, "Invalid Drive deletion acknowledgement.");
  }
  if (parsed.data.length === 0) return { acknowledged: 0 };

  const unique = new Set<string>();
  for (const item of parsed.data) {
    if (unique.has(item.quizId)) {
      throw new AppHttpError(400, "Duplicate deletion acknowledgement.");
    }
    unique.add(item.quizId);
  }

  const now = Date.now();
  const statements: D1PreparedStatement[] = parsed.data.map((item) =>
    db
      .prepare(
        `UPDATE creator_space_sync_tombstones
         SET drive_synced_at = ?4
         WHERE space_id = ?1 AND quiz_id = ?2
           AND revision = ?3 AND drive_synced_at IS NULL`,
      )
      .bind(session.spaceId, item.quizId, item.revision, now),
  );
  await db.batch(statements);
  const verified = await db
    .prepare(
      `SELECT COUNT(*) AS total
       FROM creator_space_sync_tombstones
       WHERE space_id = ?1 AND quiz_id IN (${parsed.data.map(() => "?").join(",")})
         AND drive_synced_at IS NOT NULL`,
    )
    .bind(session.spaceId, ...parsed.data.map((item) => item.quizId))
    .first<{ total: number }>();
  if (Number(verified?.total ?? 0) !== parsed.data.length) {
    throw new AppHttpError(
      409,
      "One or more deletion markers changed before Drive acknowledgement.",
    );
  }
  return { acknowledged: parsed.data.length };
}
