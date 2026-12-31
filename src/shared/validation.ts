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

export type CreateQuizInput = z.infer<typeof createQuizSchema>;
export type UpdateQuizInput = z.infer<typeof updateQuizSchema>;
export type SubmitAttemptInput = z.infer<typeof submitAttemptSchema>;
