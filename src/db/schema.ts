import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const quizzes = pgTable(
  "quizzes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    category: text("category").notNull(),
    creatorName: text("creator_name").notNull(),
    coverKey: text("cover_key"),
    locale: text("locale").notNull().default("en"),
    isPublic: boolean("is_public").notNull().default(false),
    isClosed: boolean("is_closed").notNull().default(false),
    recoveryCodeHash: text("recovery_code_hash").notNull(),
    recoveryFailedAttempts: integer("recovery_failed_attempts")
      .notNull()
      .default(0),
    recoveryLockedUntil: timestamp("recovery_locked_until", {
      withTimezone: true,
    }),
    isLocked: boolean("is_locked").notNull().default(false),
    submissionCount: integer("submission_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("quizzes_created_at_idx").on(table.createdAt),
    index("quizzes_category_idx").on(table.category),
    index("quizzes_deleted_at_idx").on(table.deletedAt),
  ],
);

export const quizQuestions = pgTable(
  "quiz_questions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    prompt: text("prompt").notNull(),
    options: jsonb("options").$type<string[]>().notNull(),
    correctOptionIndex: integer("correct_option_index").notNull(),
    note: text("note"),
  },
  (table) => [
    uniqueIndex("quiz_questions_quiz_position_uidx").on(
      table.quizId,
      table.position,
    ),
  ],
);

// Many-to-many link between a single HttpOnly browser session token hash and authorized quizzes
export const creatorSessions = pgTable(
  "creator_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("creator_sessions_token_quiz_uidx").on(
      table.tokenHash,
      table.quizId,
    ),
    index("creator_sessions_quiz_id_idx").on(table.quizId),
    index("creator_sessions_expires_at_idx").on(table.expiresAt),
  ],
);

// Server-recorded start timestamps prevent client manipulation of submission duration
export const playSessions = pgTable(
  "play_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    participantTokenHash: text("participant_token_hash").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("play_sessions_quiz_participant_uidx").on(
      table.quizId,
      table.participantTokenHash,
    ),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    quizId: uuid("quiz_id")
      .notNull()
      .references(() => quizzes.id, { onDelete: "cascade" }),
    participantTokenHash: text("participant_token_hash").notNull(),
    playerName: text("player_name").notNull(),
    score: integer("score").notNull(),
    totalQuestions: integer("total_questions").notNull(),
    percentage: integer("percentage").notNull(),
    durationSeconds: integer("duration_seconds").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("attempts_quiz_participant_uidx").on(
      table.quizId,
      table.participantTokenHash,
    ),
    index("attempts_quiz_score_idx").on(
      table.quizId,
      table.score,
      table.durationSeconds,
    ),
  ],
);

export const attemptAnswers = pgTable(
  "attempt_answers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => quizQuestions.id, { onDelete: "cascade" }),
    selectedOptionIndex: integer("selected_option_index").notNull(),
    isCorrect: boolean("is_correct").notNull(),
  },
  (table) => [
    uniqueIndex("attempt_answers_attempt_question_uidx").on(
      table.attemptId,
      table.questionId,
    ),
  ],
);

// Persistent rate-limit windows stored in PostgreSQL (no paid Redis required)
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull().default(0),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("rate_limits_reset_at_idx").on(table.resetAt)],
);

export type QuizRow = typeof quizzes.$inferSelect;
export type QuizQuestionRow = typeof quizQuestions.$inferSelect;
export type CreatorSessionRow = typeof creatorSessions.$inferSelect;
export type PlaySessionRow = typeof playSessions.$inferSelect;
export type AttemptRow = typeof attempts.$inferSelect;
export type AttemptAnswerRow = typeof attemptAnswers.$inferSelect;
