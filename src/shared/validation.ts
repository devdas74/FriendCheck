import { z } from "zod";

const DISALLOWED_CONTENT_PATTERNS = [
  /\b(?:fuck|fucking|motherfucker)\b/i,
  /\b(?:shit|bullshit)\b/i,
  /\b(?:bitch|bitches)\b/i,
  /\b(?:asshole|dickhead)\b/i,
  /\b(?:kill yourself|go die|kys)\b/i,
  /\b(?:nigger|nigga|faggot|dyke|chink|gook|spic|wetback|kike|paki|raghead|towelhead|retard)\b/i,
];

function normalizeForFilter(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "")
    .replace(/(.)\1{2,}/gu, "$1");
}

export function isAcceptableUserContent(value: string): boolean {
  const normalized = normalizeForFilter(value);
  return !DISALLOWED_CONTENT_PATTERNS.some((pattern) =>
    pattern.test(normalized),
  );
}

const RESERVED_NICKNAMES =
  /^(?:admin|administrator|support|moderator|staff|official|friendcheck(?:\s+(?:team|support|admin))?)$/i;

export function isAcceptableNickname(value: string): boolean {
  const normalized = normalizeForFilter(value).trim();
  return (
    isAcceptableUserContent(normalized) && !RESERVED_NICKNAMES.test(normalized)
  );
}

function addContentIssue(
  value: string | undefined,
  ctx: z.RefinementCtx,
  path: Array<string | number>,
) {
  if (value !== undefined && !isAcceptableUserContent(value)) {
    ctx.addIssue({
      code: "custom",
      path,
      message:
        "Please remove abusive or threatening language before continuing.",
    });
  }
}

export const QUIZ_CATEGORIES = [
  "Friendship",
  "Habits",
  "Music",
  "Food",
  "Pop Culture",
] as const;

export const COVER_KEYS = ["hero", "weekend", "music", "food"] as const;

export const slugParamSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{6,32}$/, "Invalid quiz link identifier.");

export const quizCategorySchema = z.enum(QUIZ_CATEGORIES);

export const coverKeySchema = z.enum(COVER_KEYS);

const turnstileTokenSchema = z.string().trim().min(1).max(2048).optional();

export const reportProblemSchema = z
  .object({
    category: z.enum([
      "bug",
      "creator_space",
      "quiz_results",
      "privacy_safety",
      "suggestion",
      "other",
    ]),
    description: z
      .string()
      .trim()
      .min(10, "Please describe the problem in at least 10 characters.")
      .max(3000, "Description must be 3,000 characters or fewer."),
    email: z
      .string()
      .trim()
      .email("Enter a valid email address.")
      .max(254)
      .optional()
      .or(z.literal("")),
    turnstileToken: turnstileTokenSchema,
  })
  .strict()
  .transform((value) => ({ ...value, email: value.email || undefined }));

export const questionInputSchema = z
  .object({
    prompt: z.string().trim().min(1, "Question prompt is required.").max(140),
    options: z
      .array(z.string().trim().min(1, "Options cannot be blank.").max(80))
      .min(2, "Each question needs at least 2 options.")
      .max(4, "Each question can have at most 4 options."),
    correctOptionIndex: z.number().int().min(0).max(3),
    note: z.string().trim().max(140).optional(),
  })
  .strict()
  .refine((q) => q.correctOptionIndex < q.options.length, {
    message: "Correct option index must match one of the provided options.",
    path: ["correctOptionIndex"],
  })
  .superRefine((question, ctx) => {
    addContentIssue(question.prompt, ctx, ["prompt"]);
    question.options.forEach((option, index) =>
      addContentIssue(option, ctx, ["options", index]),
    );
    addContentIssue(question.note, ctx, ["note"]);
  });

export const createQuizSchema = z
  .object({
    title: z.string().trim().min(1, "Quiz title is required.").max(72),
    description: z.string().trim().max(140).optional(),
    category: quizCategorySchema,
    creatorName: z.string().trim().min(1, "Creator name is required.").max(32),
    coverKey: coverKeySchema.optional(),
    locale: z.enum(["en", "hi"]).optional(),
    isPublic: z.boolean().optional(),
    questions: z
      .array(questionInputSchema)
      .min(1, "Add at least 1 question.")
      .max(10, "Maximum 10 questions allowed."),
    turnstileToken: turnstileTokenSchema,
  })
  .strict()
  .superRefine((quiz, ctx) => {
    addContentIssue(quiz.title, ctx, ["title"]);
    addContentIssue(quiz.description, ctx, ["description"]);
    addContentIssue(quiz.creatorName, ctx, ["creatorName"]);
  });

export const updateQuizSchema = z
  .object({
    title: z.string().trim().min(1).max(72).optional(),
    description: z.string().trim().max(140).optional(),
    category: quizCategorySchema.optional(),
    creatorName: z.string().trim().min(1).max(32).optional(),
    coverKey: coverKeySchema.optional(),
    isPublic: z.boolean().optional(),
    isClosed: z.boolean().optional(),
    expectedRevision: z.number().int().min(1).max(1_000_000).optional(),
    questions: z
      .array(questionInputSchema)
      .min(1, "Add at least 1 question.")
      .max(10, "Maximum 10 questions allowed.")
      .optional(),
  })
  .strict()
  .refine(
    (payload) =>
      payload.title !== undefined ||
      payload.description !== undefined ||
      payload.category !== undefined ||
      payload.creatorName !== undefined ||
      payload.coverKey !== undefined ||
      payload.isPublic !== undefined ||
      payload.isClosed !== undefined ||
      payload.questions !== undefined,
    { message: "Provide at least one field to update." },
  )
  .superRefine((quiz, ctx) => {
    addContentIssue(quiz.title, ctx, ["title"]);
    addContentIssue(quiz.description, ctx, ["description"]);
    addContentIssue(quiz.creatorName, ctx, ["creatorName"]);
  });

export const creatorSessionSchema = z
  .object({
    recoveryCode: z.string().trim().min(4, "Enter your recovery code.").max(64),
    turnstileToken: turnstileTokenSchema,
  })
  .strict();

// Server computes duration strictly from play_sessions.started_at — never trust client durationSeconds
export const submitAttemptSchema = z
  .object({
    playerName: z
      .string()
      .trim()
      .max(32)
      .refine(
        isAcceptableNickname,
        "Please choose a nickname without abusive language or reserved staff names.",
      )
      .optional(),
    answers: z
      .array(
        z
          .object({
            questionId: z.string().uuid(),
            selectedOptionIndex: z.number().int().min(0).max(3),
          })
          .strict(),
      )
      .min(1)
      .max(10),
    turnstileToken: turnstileTokenSchema,
  })
  .strict();

// --- Accountless Creator Space schemas ---

export const deviceLabelSchema = z
  .string()
  .trim()
  .min(1, "Enter a device label.")
  .max(48, "Device label must be 48 characters or fewer.")
  .superRefine((label, ctx) => addContentIssue(label, ctx, []));

export const deviceIdParamSchema = z
  .string()
  .uuid("Invalid device identifier.");

export const createCreatorSpaceSchema = z
  .object({
    deviceLabel: deviceLabelSchema.optional(),
    defaultCreatorName: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine(
        isAcceptableNickname,
        "Please choose a display name without abusive language or reserved staff names.",
      )
      .optional(),
    locale: z.enum(["en", "hi"]).optional(),
    defaultIsPublic: z.boolean().optional(),
    turnstileToken: turnstileTokenSchema,
  })
  .strict();

export const updateSpacePreferencesSchema = z
  .object({
    expectedRevision: z.number().int().min(1).max(1_000_000),
    defaultCreatorName: z
      .string()
      .trim()
      .max(32)
      .refine(
        (val) => val.length === 0 || isAcceptableNickname(val),
        "Please choose a display name without abusive language or reserved staff names.",
      )
      .nullable()
      .optional(),
    locale: z.enum(["en", "hi"]).optional(),
    defaultIsPublic: z.boolean().optional(),
    syncPersonalHistory: z.boolean().optional(),
  })
  .strict()
  .refine(
    (payload) =>
      payload.defaultCreatorName !== undefined ||
      payload.locale !== undefined ||
      payload.defaultIsPublic !== undefined ||
      payload.syncPersonalHistory !== undefined,
    { message: "Provide at least one preference to update." },
  );

export const renameDeviceSchema = z
  .object({
    label: deviceLabelSchema,
  })
  .strict();

export const revokeAllDevicesSchema = z
  .object({
    confirm: z.literal(true),
  })
  .strict();

export const startPairingSchema = z
  .object({
    deviceLabel: deviceLabelSchema.optional(),
  })
  .strict();

export const pairingSecretSchema = z
  .object({
    pairingSecret: z.string().trim().min(24).max(128),
  })
  .strict();

export const inspectPairingSchema = z
  .object({
    qrPayload: z.string().trim().min(10).max(512).optional(),
    confirmationCode: z.string().trim().min(6).max(16).optional(),
  })
  .strict()
  .refine(
    (payload) =>
      Boolean(payload.qrPayload) !== Boolean(payload.confirmationCode),
    { message: "Provide either a QR pairing payload or a confirmation code." },
  );

export const decidePairingSchema = z
  .object({
    pairingId: z.string().uuid("Invalid pairing identifier."),
    confirmationCode: z.string().trim().min(6).max(16),
    decision: z.enum(["approve", "reject"]),
  })
  .strict();

export const spaceRecoverSchema = z
  .object({
    recoveryKey: z
      .string()
      .trim()
      .min(20, "Enter your complete Creator Space recovery key.")
      .max(96),
    deviceLabel: deviceLabelSchema.optional(),
    turnstileToken: turnstileTokenSchema,
  })
  .strict();

export const legacyQuizClaimSchema = z
  .object({
    slug: slugParamSchema,
    recoveryCode: z.string().trim().min(4).max(64).optional(),
    confirm: z.literal(true),
  })
  .strict();

export const localImportSchema = z
  .object({
    sourceKey: z.string().trim().min(1).max(64),
    items: z
      .array(
        z
          .object({
            dedupKey: z.string().trim().min(1).max(128),
            recordType: z.enum([
              "creator_preference",
              "legacy_quiz_claim_ref",
              "participant_attempt",
            ]),
            updatedAt: z.string().datetime().optional(),
            payload: z.record(z.string(), z.unknown()),
          })
          .strict(),
      )
      .min(1, "Select at least one local item to import.")
      .max(50, "You can import up to 50 items per request."),
  })
  .strict();

const personalAttemptSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    quizId: z.string().trim().min(1).max(128),
    quizTitle: z.string().trim().min(1).max(120),
    playerName: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .refine(
        isAcceptableNickname,
        "Please choose a nickname without abusive language or reserved staff names.",
      ),
    score: z.number().int().min(0).max(10),
    totalQuestions: z.number().int().min(1).max(10),
    percentage: z.number().min(0).max(100),
    durationSeconds: z.number().int().min(0).max(86_400),
    answers: z.array(z.number().int().min(0).max(3)).min(1).max(10),
    completedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((attempt, ctx) => {
    if (attempt.score > attempt.totalQuestions) {
      ctx.addIssue({
        code: "custom",
        path: ["score"],
        message: "Score cannot exceed the number of questions.",
      });
    }
    if (attempt.answers.length !== attempt.totalQuestions) {
      ctx.addIssue({
        code: "custom",
        path: ["answers"],
        message: "Answer count must match the number of questions.",
      });
    }
    const expected = (attempt.score / attempt.totalQuestions) * 100;
    if (Math.abs(attempt.percentage - expected) > 1.1) {
      ctx.addIssue({
        code: "custom",
        path: ["percentage"],
        message: "Percentage does not match the score.",
      });
    }
    addContentIssue(attempt.quizTitle, ctx, ["quizTitle"]);
  });

export const personalHistorySyncSchema = z
  .object({
    attempts: z
      .array(personalAttemptSchema)
      .min(1, "Select at least one personal attempt.")
      .max(25, "You can sync up to 25 personal attempts per request."),
  })
  .strict();

export type PersonalAttemptInput = z.infer<typeof personalAttemptSchema>;
export type PersonalHistorySyncInput = z.infer<
  typeof personalHistorySyncSchema
>;

export type CreateQuizInput = z.infer<typeof createQuizSchema>;
export type UpdateQuizInput = z.infer<typeof updateQuizSchema>;
export type SubmitAttemptInput = z.infer<typeof submitAttemptSchema>;
export type CreateCreatorSpaceInput = z.infer<typeof createCreatorSpaceSchema>;
export type UpdateSpacePreferencesInput = z.infer<
  typeof updateSpacePreferencesSchema
>;
export type StartPairingInput = z.infer<typeof startPairingSchema>;
export type InspectPairingInput = z.infer<typeof inspectPairingSchema>;
export type DecidePairingInput = z.infer<typeof decidePairingSchema>;
export type SpaceRecoverInput = z.infer<typeof spaceRecoverSchema>;
export type LegacyQuizClaimInput = z.infer<typeof legacyQuizClaimSchema>;
export type LocalImportInput = z.infer<typeof localImportSchema>;
