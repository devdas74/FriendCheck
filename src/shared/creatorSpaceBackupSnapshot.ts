import { z } from "zod";

export const creatorSpaceBackupQuizQuestionSchema = z
  .object({
    id: z.string().min(1).max(128),
    prompt: z.string().min(1).max(140),
    options: z.array(z.string().min(1).max(80)).min(2).max(4),
    correctIndex: z.number().int().min(0).max(3).optional(),
    note: z.string().max(140).optional(),
  })
  .strict();

export const creatorSpaceBackupQuizSchema = z
  .object({
    id: z.string().min(1).max(128),
    slug: z.string().min(1).max(128).optional(),
    title: z.string().min(1).max(72),
    description: z.string().max(140),
    category: z.enum(["Friendship", "Habits", "Music", "Food", "Pop Culture"]),
    creatorName: z.string().min(1).max(32),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime().optional(),
    questions: z.array(creatorSpaceBackupQuizQuestionSchema).min(1).max(10),
    isPublic: z.boolean().optional(),
    isClosed: z.boolean().optional(),
    isLocked: z.boolean().optional(),
    revision: z.number().int().positive().optional(),
    recordVersion: z.number().int().positive().optional(),
    coverKey: z.enum(["hero", "weekend", "music", "food"]).optional(),
    locale: z.enum(["en", "hi"]).optional(),
  })
  .strict();

export const creatorSpaceBackupAttemptSchema = z
  .object({
    id: z.string().min(1).max(128),
    quizId: z.string().min(1).max(128),
    quizTitle: z.string().min(1).max(72),
    playerName: z.string().min(1).max(32),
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
    selectedOptionIndex: z.number().int().min(0).max(3),
  })
  .strict();

export const creatorSpaceBackupParticipantSchema = z
  .object({
    attemptId: z.string().min(1).max(128),
    playerName: z.string().min(1).max(32),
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
    defaultCreatorName: z.string().max(32).nullable(),
    locale: z.enum(["en", "hi"]),
    defaultIsPublic: z.boolean(),
    syncPersonalHistory: z.boolean(),
  })
  .strict();

const deletedQuizSchema = z
  .object({
    quizId: z.string().min(1).max(128),
    slug: z.string().min(1).max(128),
    revision: z.number().int().positive(),
    deletedAt: z.string().datetime(),
  })
  .strict();

const localDataSchema = z
  .object({
    quizzes: z.array(creatorSpaceBackupQuizSchema).max(10000),
    attempts: z.array(creatorSpaceBackupAttemptSchema).max(100000),
    playerName: z.string().max(32),
  })
  .strict();

const creatorSpaceDataV1Schema = z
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
  .strict();

const creatorSpaceDataV2Schema = z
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
    deletedQuizzes: z.array(deletedQuizSchema).max(100000),
  })
  .strict();

const creatorSpaceBackupSnapshotV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    createdAt: z.string().datetime(),
    sourceSpaceId: z.string().min(1).max(128),
    preferences: preferencesSchema,
    localData: localDataSchema,
    creatorSpaceData: creatorSpaceDataV1Schema,
  })
  .strict();

export const creatorSpaceBackupSnapshotSchema = z
  .object({
    schemaVersion: z.literal(2),
    createdAt: z.string().datetime(),
    sourceSpaceId: z.string().min(1).max(128),
    preferences: preferencesSchema,
    syncMetadata: z
      .object({
        preferencesRevision: z.number().int().positive(),
        snapshotFingerprint: z
          .string()
          .regex(/^[a-f0-9]{64}$/i)
          .optional(),
        driveFileVersion: z.string().min(1).optional(),
      })
      .strict(),
    localData: localDataSchema,
    creatorSpaceData: creatorSpaceDataV2Schema,
  })
  .strict()
  .superRefine((snapshot, context) => {
    const activeQuizIds = new Set(
      snapshot.creatorSpaceData.quizzes.map((item) => item.quiz.id),
    );
    for (const tombstone of snapshot.creatorSpaceData.deletedQuizzes) {
      if (activeQuizIds.has(tombstone.quizId)) {
        context.addIssue({
          code: "custom",
          path: ["creatorSpaceData", "deletedQuizzes"],
          message:
            "A quiz cannot be both active and marked as deleted in the same backup.",
        });
      }
    }
    if (
      !snapshot.preferences.syncPersonalHistory &&
      snapshot.creatorSpaceData.personalAttempts.length > 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["creatorSpaceData", "personalAttempts"],
        message:
          "Personal history must not be included while synchronization is disabled.",
      });
    }
  });

export type CreatorSpaceBackupSnapshot = z.infer<
  typeof creatorSpaceBackupSnapshotSchema
>;

export function validateCreatorSpaceBackupSnapshot(
  input: unknown,
): CreatorSpaceBackupSnapshot {
  const current = creatorSpaceBackupSnapshotSchema.safeParse(input);
  if (current.success) return current.data;

  const legacy = creatorSpaceBackupSnapshotV1Schema.safeParse(input);
  if (!legacy.success) {
    throw current.error;
  }

  // Version 1 backups included already-synchronized personal history even
  // when future synchronization was OFF. Upgrade conservatively: preserve
  // it only when the snapshot's explicit opt-in is enabled.
  return creatorSpaceBackupSnapshotSchema.parse({
    ...legacy.data,
    schemaVersion: 2,
    syncMetadata: { preferencesRevision: 1 },
    creatorSpaceData: {
      ...legacy.data.creatorSpaceData,
      personalAttempts: legacy.data.preferences.syncPersonalHistory
        ? legacy.data.creatorSpaceData.personalAttempts
        : [],
      deletedQuizzes: [],
    },
  });
}
