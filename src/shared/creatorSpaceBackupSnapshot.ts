import { z } from "zod";

export const creatorSpaceBackupQuizQuestionSchema = z
  .object({
    id: z.string().min(1).max(128),
    prompt: z.string().min(1).max(2000),
    options: z.array(z.string().min(1).max(500)).min(2).max(4),
    correctIndex: z.number().int().min(0).max(3).optional(),
    note: z.string().max(2000).optional(),
  })
  .strict();

export const creatorSpaceBackupQuizSchema = z
  .object({
    id: z.string().min(1).max(128),
    slug: z.string().min(1).max(128).optional(),
    title: z.string().min(1).max(120),
    description: z.string().max(1000),
    category: z.enum(["Friendship", "Habits", "Music", "Food", "Pop Culture"]),
    creatorName: z.string().min(1).max(48),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime().optional(),
    questions: z.array(creatorSpaceBackupQuizQuestionSchema).min(1).max(10),
    isPublic: z.boolean().optional(),
    isClosed: z.boolean().optional(),
    isLocked: z.boolean().optional(),
    revision: z.number().int().positive().optional(),
    coverKey: z.enum(["hero", "weekend", "music", "food"]).optional(),
    locale: z.enum(["en", "hi"]).optional(),
  })
  .strict();

export const creatorSpaceBackupAttemptSchema = z
  .object({
    id: z.string().min(1).max(128),
    quizId: z.string().min(1).max(128),
    quizTitle: z.string().min(1).max(120),
    playerName: z.string().min(1).max(48),
    score: z.number().int().min(0),
    totalQuestions: z.number().int().positive().max(10),
    percentage: z.number().min(0).max(100),
    durationSeconds: z.number().int().min(0),
    answers: z.array(z.number().int().min(0).max(3)).max(10),
    completedAt: z.string().datetime(),
  })
  .strict();

export const creatorSpaceBackupParticipantAnswerSchema = z
  .object({
    questionId: z.string().min(1).max(128),
    prompt: z.string().min(1).max(2000),
    options: z.array(z.string().min(1).max(500)).min(2).max(4),
    selectedOptionIndex: z.number().int().min(0).max(3),
    correctOptionIndex: z.number().int().min(0).max(3),
    isCorrect: z.boolean(),
  })
  .strict();

export const creatorSpaceBackupParticipantSchema = z
  .object({
    attemptId: z.string().min(1).max(128),
    playerName: z.string().min(1).max(48),
    score: z.number().int().min(0),
    totalQuestions: z.number().int().positive().max(10),
    percentage: z.number().min(0).max(100),
    durationSeconds: z.number().int().min(0),
    completedAt: z.string().datetime(),
    answers: z.array(creatorSpaceBackupParticipantAnswerSchema).max(10),
  })
  .strict();

const preferencesSchema = z
  .object({
    defaultCreatorName: z.string().max(48).nullable(),
    locale: z.enum(["en", "hi"]),
    defaultIsPublic: z.boolean(),
    syncPersonalHistory: z.boolean(),
  })
  .strict();

export const creatorSpaceBackupSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    createdAt: z.string().datetime(),
    sourceSpaceId: z.string().min(1).max(128),
    preferences: preferencesSchema,
    localData: z
      .object({
        quizzes: z.array(creatorSpaceBackupQuizSchema).max(10000),
        attempts: z.array(creatorSpaceBackupAttemptSchema).max(100000),
        playerName: z.string().max(48),
      })
      .strict(),
    creatorSpaceData: z
      .object({
        quizzes: z
          .array(
            z
              .object({
                quiz: creatorSpaceBackupQuizSchema,
                participants: z
                  .array(creatorSpaceBackupParticipantSchema)
                  .max(100000),
              })
              .strict(),
          )
          .max(10000),
        personalAttempts: z.array(creatorSpaceBackupAttemptSchema).max(100000),
      })
      .strict(),
  })
  .strict();

export type CreatorSpaceBackupSnapshot = z.infer<
  typeof creatorSpaceBackupSnapshotSchema
>;

export function validateCreatorSpaceBackupSnapshot(
  input: unknown,
): CreatorSpaceBackupSnapshot {
  return creatorSpaceBackupSnapshotSchema.parse(input);
}
