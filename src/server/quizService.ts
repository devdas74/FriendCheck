import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import {
  attemptAnswers,
  attempts,
  creatorSessions,
  playSessions,
  quizQuestions,
  quizzes,
} from "../db/schema.ts";
import {
  SESSION_TTL_MS,
  generateGuestName,
  generateOpaqueToken,
  generateRecoveryCode,
  generateSlug,
  hashRecoveryCode,
  hashToken,
  verifyRecoveryCode,
} from "./crypto.ts";
import type {
  CreateQuizInput,
  SubmitAttemptInput,
  UpdateQuizInput,
} from "./validation.ts";

const MAX_RECOVERY_FAILURES = 5;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;
const MAX_DURATION_SECONDS = 36000; // 10 hours ceiling

export class AppHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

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

function mapRankings(
  rows: Array<{
    playerName: string;
    score: number;
    totalQuestions: number;
    percentage: number;
    durationSeconds: number;
    completedAt: Date;
  }>,
): LeaderboardEntryDto[] {
  return rows.map((row, idx) => ({
    rank: idx + 1,
    playerName: row.playerName,
    score: row.score,
    totalQuestions: row.totalQuestions,
    percentage: row.percentage,
    durationSeconds: row.durationSeconds,
    completedAt: row.completedAt.toISOString(),
  }));
}

export async function createQuizInDb(
  input: CreateQuizInput,
  existingCreatorToken?: string,
): Promise<{
  quiz: PublicQuizSummaryDto;
  recoveryCode: string;
  creatorSessionToken: string;
  creatorSessionExpiresAt: Date;
}> {
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = await hashRecoveryCode(recoveryCode);
  const creatorSessionToken = resolveSessionToken(existingCreatorToken);
  const tokenHash = hashToken(creatorSessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const description =
    input.description?.trim() ||
    `A ${input.questions.length}-question ${input.category.toLowerCase()} quiz created by ${input.creatorName}.`;
  const coverKey = input.coverKey ?? defaultCoverForCategory(input.category);
  const isPublic = input.isPublic ?? false;

  // Retry slug generation if an ultra-rare unique collision occurs
  let slug = generateSlug();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const created = await db.transaction(async (tx) => {
        const [quizRow] = await tx
          .insert(quizzes)
          .values({
            slug,
            title: input.title,
            description,
            category: input.category,
            creatorName: input.creatorName,
            coverKey,
            locale: input.locale ?? "en",
            isPublic,
            isClosed: false,
            recoveryCodeHash,
          })
          .returning();

        await tx.insert(quizQuestions).values(
          input.questions.map((q, index) => ({
            quizId: quizRow.id,
            position: index,
            prompt: q.prompt,
            options: q.options,
            correctOptionIndex: q.correctOptionIndex,
            note: q.note?.trim() || null,
          })),
        );

        await tx
          .insert(creatorSessions)
          .values({
            quizId: quizRow.id,
            tokenHash,
            expiresAt,
            revokedAt: null,
          })
          .onConflictDoUpdate({
            target: [creatorSessions.tokenHash, creatorSessions.quizId],
            set: { expiresAt, revokedAt: null },
          });

        return quizRow;
      });

      return {
        quiz: {
          id: created.id,
          slug: created.slug,
          title: created.title,
          description: created.description,
          category: created.category,
          creatorName: created.creatorName,
          coverKey: created.coverKey,
          locale: created.locale,
          isPublic: created.isPublic,
          isClosed: created.isClosed,
          isLocked: created.isLocked,
          questionCount: input.questions.length,
          submissionCount: created.submissionCount,
          createdAt: created.createdAt.toISOString(),
        },
        recoveryCode,
        creatorSessionToken,
        creatorSessionExpiresAt: expiresAt,
      };
    } catch (error) {
      const pgCode =
        (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === "23505" && attempt < 2) {
        slug = generateSlug();
        continue;
      }
      console.error("Failed to create quiz:", error);
      throw new Error("Could not save quiz right now.", { cause: error });
    }
  }

  throw new Error("Could not generate a unique quiz link.");
}

/**
 * Only explicitly public quizzes (isPublic = true) appear in Discover.
 * Private-by-link quizzes are never leaked in public listings.
 */
export async function listPublicQuizzes(
  limitCount = 24,
): Promise<PublicQuizSummaryDto[]> {
  try {
    const rows = await db
      .select({
        id: quizzes.id,
        slug: quizzes.slug,
        title: quizzes.title,
        description: quizzes.description,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        coverKey: quizzes.coverKey,
        locale: quizzes.locale,
        isPublic: quizzes.isPublic,
        isClosed: quizzes.isClosed,
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
        questionCount: sql<number>`count(${quizQuestions.id})::int`,
      })
      .from(quizzes)
      .leftJoin(quizQuestions, eq(quizQuestions.quizId, quizzes.id))
      .where(and(isNull(quizzes.deletedAt), eq(quizzes.isPublic, true)))
      .groupBy(quizzes.id)
      .orderBy(desc(quizzes.createdAt))
      .limit(Math.min(50, Math.max(1, limitCount)));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      category: row.category,
      creatorName: row.creatorName,
      coverKey: row.coverKey,
      locale: row.locale,
      isPublic: row.isPublic,
      isClosed: row.isClosed,
      isLocked: row.isLocked,
      submissionCount: row.submissionCount,
      questionCount: Number(row.questionCount),
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error("Failed to list public quizzes:", error);
    throw new Error("Could not load quizzes right now.", { cause: error });
  }
}

/**
 * Strictly returns only quizzes authorized by the caller's HttpOnly creator cookie.
 */
/**
 * SEO discovery is deliberately narrower than private-by-link quiz retrieval:
 * only open, explicitly public, non-deleted quizzes may enter the sitemap.
 */
export async function listIndexablePublicQuizzes(): Promise<
  Array<{ slug: string; updatedAt: string }>
> {
  try {
    const rows = await db
      .select({ slug: quizzes.slug, updatedAt: quizzes.updatedAt })
      .from(quizzes)
      .where(
        and(
          eq(quizzes.isPublic, true),
          eq(quizzes.isClosed, false),
          isNull(quizzes.deletedAt),
        ),
      )
      .orderBy(desc(quizzes.updatedAt))
      .limit(49996);

    return rows.map((row) => ({
      slug: row.slug,
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (error) {
    console.error("Failed to list indexable quizzes:", error);
    throw new Error("Could not build the sitemap right now.", { cause: error });
  }
}

/**
 * Metadata lookup is public-only and never reads questions, answer keys or creator data.
 * Closed public quizzes can still be opened by their link, but are marked noindex.
 */
export async function getPublicQuizSeoMetadata(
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
  try {
    const [row] = await db
      .select({
        slug: quizzes.slug,
        title: quizzes.title,
        description: quizzes.description,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        isClosed: quizzes.isClosed,
        updatedAt: quizzes.updatedAt,
      })
      .from(quizzes)
      .where(
        and(
          eq(quizzes.slug, slug),
          eq(quizzes.isPublic, true),
          isNull(quizzes.deletedAt),
        ),
      )
      .limit(1);

    if (!row) return null;
    return { ...row, updatedAt: row.updatedAt.toISOString() };
  } catch (error) {
    console.error("Failed to load public quiz SEO metadata:", error);
    throw new Error("Could not load quiz metadata right now.", { cause: error });
  }
}

export async function listCreatorQuizzes(
  rawSessionToken: string | undefined,
): Promise<CreatorQuizSummaryDto[]> {
  if (!rawSessionToken || rawSessionToken.length < 16) {
    return [];
  }
  const tokenHash = hashToken(rawSessionToken);
  const now = new Date();

  try {
    const rows = await db
      .select({
        id: quizzes.id,
        slug: quizzes.slug,
        title: quizzes.title,
        description: quizzes.description,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        coverKey: quizzes.coverKey,
        locale: quizzes.locale,
        isPublic: quizzes.isPublic,
        isClosed: quizzes.isClosed,
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
        updatedAt: quizzes.updatedAt,
        questionCount: sql<number>`(select count(*)::int from quiz_questions qq where qq.quiz_id = ${quizzes.id})`,
        averagePercentage: sql<
          number | null
        >`(select round(avg(a.percentage))::int from attempts a where a.quiz_id = ${quizzes.id})`,
      })
      .from(creatorSessions)
      .innerJoin(quizzes, eq(creatorSessions.quizId, quizzes.id))
      .where(
        and(
          eq(creatorSessions.tokenHash, tokenHash),
          isNull(creatorSessions.revokedAt),
          gt(creatorSessions.expiresAt, now),
          isNull(quizzes.deletedAt),
        ),
      )
      .orderBy(desc(quizzes.createdAt));

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      description: row.description,
      category: row.category,
      creatorName: row.creatorName,
      coverKey: row.coverKey,
      locale: row.locale,
      isPublic: row.isPublic,
      isClosed: row.isClosed,
      isLocked: row.isLocked,
      submissionCount: row.submissionCount,
      questionCount: Number(row.questionCount),
      averagePercentage:
        row.averagePercentage === null ? null : Number(row.averagePercentage),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  } catch (error) {
    console.error("Failed to list creator quizzes:", error);
    throw new Error("Could not load your quizzes right now.", { cause: error });
  }
}

export async function getPublicQuizBySlug(
  slug: string,
  participantTokenHash: string | null,
): Promise<PublicQuizDto | null> {
  try {
    const [quizRow] = await db
      .select({
        id: quizzes.id,
        slug: quizzes.slug,
        title: quizzes.title,
        description: quizzes.description,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        coverKey: quizzes.coverKey,
        locale: quizzes.locale,
        isPublic: quizzes.isPublic,
        isClosed: quizzes.isClosed,
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
      })
      .from(quizzes)
      .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) return null;

    // Strictly select only public question columns — NEVER correctOptionIndex or note
    const questionRows = await db
      .select({
        id: quizQuestions.id,
        position: quizQuestions.position,
        prompt: quizQuestions.prompt,
        options: quizQuestions.options,
      })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, quizRow.id))
      .orderBy(asc(quizQuestions.position));

    let alreadySubmitted = false;
    if (participantTokenHash) {
      const [existing] = await db
        .select({ id: attempts.id })
        .from(attempts)
        .where(
          and(
            eq(attempts.quizId, quizRow.id),
            eq(attempts.participantTokenHash, participantTokenHash),
          ),
        )
        .limit(1);
      alreadySubmitted = Boolean(existing);
    }

    return {
      id: quizRow.id,
      slug: quizRow.slug,
      title: quizRow.title,
      description: quizRow.description,
      category: quizRow.category,
      creatorName: quizRow.creatorName,
      coverKey: quizRow.coverKey,
      locale: quizRow.locale,
      isPublic: quizRow.isPublic,
      isClosed: quizRow.isClosed,
      isLocked: quizRow.isLocked,
      submissionCount: quizRow.submissionCount,
      createdAt: quizRow.createdAt.toISOString(),
      questions: questionRows,
      alreadySubmitted,
    };
  } catch (error) {
    console.error("Failed to load public quiz:", error);
    throw new Error("Could not load quiz right now.", { cause: error });
  }
}

export async function getPublicQuizLeaderboard(slug: string): Promise<{
  quiz: Pick<
    PublicQuizSummaryDto,
    "id" | "slug" | "title" | "category" | "creatorName" | "submissionCount"
  >;
  entries: LeaderboardEntryDto[];
}> {
  try {
    const [quizRow] = await db
      .select({
        id: quizzes.id,
        slug: quizzes.slug,
        title: quizzes.title,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        submissionCount: quizzes.submissionCount,
      })
      .from(quizzes)
      .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) {
      throw new AppHttpError(404, "Quiz not found.");
    }

    // Public leaderboard strictly excludes individual answer choices & participant hashes
    const rows = await db
      .select({
        playerName: attempts.playerName,
        score: attempts.score,
        totalQuestions: attempts.totalQuestions,
        percentage: attempts.percentage,
        durationSeconds: attempts.durationSeconds,
        completedAt: attempts.completedAt,
      })
      .from(attempts)
      .where(eq(attempts.quizId, quizRow.id))
      .orderBy(
        desc(attempts.percentage),
        desc(attempts.score),
        asc(attempts.durationSeconds),
        asc(attempts.completedAt),
      )
      .limit(50);

    return {
      quiz: quizRow,
      entries: mapRankings(rows),
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Failed to load public leaderboard:", error);
    throw new Error("Could not load leaderboard right now.", { cause: error });
  }
}

export async function verifyCreatorSessionForSlug(
  slug: string,
  rawToken: string | undefined,
): Promise<{ quizId: string; sessionId: string } | null> {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  try {
    const [row] = await db
      .select({
        quizId: quizzes.id,
        sessionId: creatorSessions.id,
      })
      .from(creatorSessions)
      .innerJoin(quizzes, eq(creatorSessions.quizId, quizzes.id))
      .where(
        and(
          eq(creatorSessions.tokenHash, tokenHash),
          eq(quizzes.slug, slug),
          isNull(creatorSessions.revokedAt),
          isNull(quizzes.deletedAt),
          gt(creatorSessions.expiresAt, now),
        ),
      )
      .limit(1);

    return row ?? null;
  } catch (error) {
    console.error("Failed to verify creator session:", error);
    throw new Error("Authorization check failed.", { cause: error });
  }
}

export async function authenticateCreatorWithRecoveryCode(
  slug: string,
  recoveryCode: string,
  existingCreatorToken?: string,
): Promise<{
  sessionToken: string;
  expiresAt: Date;
}> {
  try {
    const result = await db.transaction(async (tx) => {
      const [quizRow] = await tx
        .select()
        .from(quizzes)
        .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
        .for("update")
        .limit(1);

      if (!quizRow) {
        return { kind: "not_found" as const };
      }

      const now = new Date();
      if (quizRow.recoveryLockedUntil && quizRow.recoveryLockedUntil > now) {
        return { kind: "locked" as const };
      }

      const ok = await verifyRecoveryCode(
        recoveryCode,
        quizRow.recoveryCodeHash,
      );
      if (!ok) {
        const nextFailures = quizRow.recoveryFailedAttempts + 1;
        const lockUntil =
          nextFailures >= MAX_RECOVERY_FAILURES
            ? new Date(now.getTime() + RECOVERY_LOCKOUT_MS)
            : null;

        await tx
          .update(quizzes)
          .set({
            recoveryFailedAttempts: nextFailures,
            recoveryLockedUntil: lockUntil,
            updatedAt: now,
          })
          .where(eq(quizzes.id, quizRow.id));

        return lockUntil
          ? { kind: "locked" as const }
          : { kind: "invalid" as const };
      }

      await tx
        .update(quizzes)
        .set({
          recoveryFailedAttempts: 0,
          recoveryLockedUntil: null,
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizRow.id));

      const sessionToken = resolveSessionToken(existingCreatorToken);
      const tokenHash = hashToken(sessionToken);
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

      await tx
        .insert(creatorSessions)
        .values({
          quizId: quizRow.id,
          tokenHash,
          expiresAt,
          revokedAt: null,
        })
        .onConflictDoUpdate({
          target: [creatorSessions.tokenHash, creatorSessions.quizId],
          set: { expiresAt, revokedAt: null },
        });

      return { kind: "ok" as const, sessionToken, expiresAt };
    });

    if (result.kind === "not_found") {
      throw new AppHttpError(404, "Quiz not found.");
    }
    if (result.kind === "locked") {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    if (result.kind === "invalid") {
      throw new AppHttpError(401, "Invalid recovery code.");
    }

    return {
      sessionToken: result.sessionToken,
      expiresAt: result.expiresAt,
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Creator authentication failed:", error);
    throw new Error("Could not verify recovery code right now.", {
      cause: error,
    });
  }
}

export const DELETED_QUIZ_RECOVERY_MS = 30 * 24 * 60 * 60 * 1000;
const DELETED_QUIZ_PURGE_BATCH_SIZE = 100;

/**
 * Restore a quiz only while its server-recorded deletion timestamp is inside
 * the 30-day recovery window. The row lock serializes restore against purge.
 */
export async function restoreDeletedQuizWithRecoveryCode(
  slug: string,
  recoveryCode: string,
  existingCreatorToken?: string,
): Promise<{ sessionToken: string; expiresAt: Date }> {
  try {
    const result = await db.transaction(async (tx) => {
      const now = new Date();
      const recoveryCutoff = new Date(now.getTime() - DELETED_QUIZ_RECOVERY_MS);
      const [quizRow] = await tx
        .select()
        .from(quizzes)
        .where(
          and(eq(quizzes.slug, slug), gt(quizzes.deletedAt, recoveryCutoff)),
        )
        .for("update")
        .limit(1);

      if (!quizRow) return { kind: "not_found" as const };
      if (quizRow.recoveryLockedUntil && quizRow.recoveryLockedUntil > now) {
        return { kind: "locked" as const };
      }

      const ok = await verifyRecoveryCode(
        recoveryCode,
        quizRow.recoveryCodeHash,
      );
      if (!ok) {
        const nextFailures = quizRow.recoveryFailedAttempts + 1;
        const lockUntil =
          nextFailures >= MAX_RECOVERY_FAILURES
            ? new Date(now.getTime() + RECOVERY_LOCKOUT_MS)
            : null;
        await tx
          .update(quizzes)
          .set({
            recoveryFailedAttempts: nextFailures,
            recoveryLockedUntil: lockUntil,
            updatedAt: now,
          })
          .where(eq(quizzes.id, quizRow.id));
        return lockUntil
          ? { kind: "locked" as const }
          : { kind: "invalid" as const };
      }

      await tx
        .update(quizzes)
        .set({
          deletedAt: null,
          isPublic: false,
          isClosed: true,
          recoveryFailedAttempts: 0,
          recoveryLockedUntil: null,
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizRow.id));

      const sessionToken = resolveSessionToken(existingCreatorToken);
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
      await tx
        .insert(creatorSessions)
        .values({
          quizId: quizRow.id,
          tokenHash: hashToken(sessionToken),
          expiresAt,
          revokedAt: null,
        })
        .onConflictDoUpdate({
          target: [creatorSessions.tokenHash, creatorSessions.quizId],
          set: { expiresAt, revokedAt: null },
        });

      return { kind: "ok" as const, sessionToken, expiresAt };
    });

    if (result.kind === "not_found") {
      throw new AppHttpError(
        404,
        "Deleted quiz not found or its 30-day recovery period has expired.",
      );
    }
    if (result.kind === "locked") {
      throw new AppHttpError(
        429,
        "Too many invalid recovery attempts. Try again in 15 minutes.",
      );
    }
    if (result.kind === "invalid") {
      throw new AppHttpError(401, "Invalid recovery code.");
    }
    return { sessionToken: result.sessionToken, expiresAt: result.expiresAt };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Deleted quiz restoration failed:", error);
    throw new Error("Could not restore this quiz right now.", { cause: error });
  }
}

/**
 * Permanently removes expired deleted quizzes in small, concurrency-safe batches.
 * Restore checks the timestamp independently, so delayed cleanup never extends
 * the 30-day recovery period.
 */
export async function purgeExpiredDeletedQuizzes(): Promise<number> {
  const cutoff = new Date(Date.now() - DELETED_QUIZ_RECOVERY_MS);
  const result = await db.execute(sql`
    WITH expired AS (
      SELECT id
      FROM quizzes
      WHERE deleted_at IS NOT NULL AND deleted_at <= ${cutoff}
      ORDER BY deleted_at
      LIMIT ${DELETED_QUIZ_PURGE_BATCH_SIZE}
      FOR UPDATE SKIP LOCKED
    )
    DELETE FROM quizzes AS q
    USING expired
    WHERE q.id = expired.id
    RETURNING q.id
  `);
  return result.rowCount ?? 0;
}

export async function getCreatorQuizDetails(
  slug: string,
  rawSessionToken: string | undefined,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(slug, rawSessionToken);
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  try {
    const [quizRow] = await db
      .select({
        id: quizzes.id,
        slug: quizzes.slug,
        title: quizzes.title,
        description: quizzes.description,
        category: quizzes.category,
        creatorName: quizzes.creatorName,
        coverKey: quizzes.coverKey,
        locale: quizzes.locale,
        isPublic: quizzes.isPublic,
        isClosed: quizzes.isClosed,
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
        updatedAt: quizzes.updatedAt,
      })
      .from(quizzes)
      .where(and(eq(quizzes.id, session.quizId), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) {
      throw new AppHttpError(404, "Quiz not found.");
    }

    const questionRows = await db
      .select({
        id: quizQuestions.id,
        position: quizQuestions.position,
        prompt: quizQuestions.prompt,
        options: quizQuestions.options,
        correctOptionIndex: quizQuestions.correctOptionIndex,
        note: quizQuestions.note,
      })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, quizRow.id))
      .orderBy(asc(quizQuestions.position));

    return {
      ...quizRow,
      createdAt: quizRow.createdAt.toISOString(),
      updatedAt: quizRow.updatedAt.toISOString(),
      questions: questionRows,
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Failed to load creator quiz details:", error);
    throw new Error("Could not load quiz details.", { cause: error });
  }
}

const CREATOR_PARTICIPANT_PAGE_SIZE = 25;

export async function getCreatorDashboard(
  slug: string,
  rawSessionToken: string | undefined,
  requestedPage = 1,
): Promise<CreatorDashboardDto> {
  const quiz = await getCreatorQuizDetails(slug, rawSessionToken);
  const requested =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, 100000)
      : 1;

  try {
    const [aggregate] = await db
      .select({
        totalSubmissions: sql<number>`count(*)::int`,
        averagePercentage: sql<
          number | null
        >`round(avg(${attempts.percentage}))::int`,
        highestScore: sql<number | null>`max(${attempts.score})::int`,
        fastestDurationSeconds: sql<
          number | null
        >`min(${attempts.durationSeconds})::int`,
      })
      .from(attempts)
      .where(eq(attempts.quizId, quiz.id));

    const totalSubmissions = Number(aggregate?.totalSubmissions ?? 0);
    const totalPages = Math.max(
      1,
      Math.ceil(totalSubmissions / CREATOR_PARTICIPANT_PAGE_SIZE),
    );
    const page = Math.min(requested, totalPages);
    const offset = (page - 1) * CREATOR_PARTICIPANT_PAGE_SIZE;

    const rankingRows = await db
      .select({
        playerName: attempts.playerName,
        score: attempts.score,
        totalQuestions: attempts.totalQuestions,
        percentage: attempts.percentage,
        durationSeconds: attempts.durationSeconds,
        completedAt: attempts.completedAt,
      })
      .from(attempts)
      .where(eq(attempts.quizId, quiz.id))
      .orderBy(
        desc(attempts.percentage),
        desc(attempts.score),
        asc(attempts.durationSeconds),
        asc(attempts.completedAt),
      )
      .limit(50);

    const attemptRows = await db
      .select({
        id: attempts.id,
        playerName: attempts.playerName,
        score: attempts.score,
        totalQuestions: attempts.totalQuestions,
        percentage: attempts.percentage,
        durationSeconds: attempts.durationSeconds,
        completedAt: attempts.completedAt,
      })
      .from(attempts)
      .where(eq(attempts.quizId, quiz.id))
      .orderBy(desc(attempts.completedAt), desc(attempts.id))
      .limit(CREATOR_PARTICIPANT_PAGE_SIZE)
      .offset(offset);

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

    if (attemptRows.length > 0) {
      const answerRows = await db
        .select({
          attemptId: attemptAnswers.attemptId,
          questionId: attemptAnswers.questionId,
          selectedOptionIndex: attemptAnswers.selectedOptionIndex,
          isCorrect: attemptAnswers.isCorrect,
        })
        .from(attemptAnswers)
        .where(
          inArray(
            attemptAnswers.attemptId,
            attemptRows.map((row) => row.id),
          ),
        );

      for (const ans of answerRows) {
        const q = questionById.get(ans.questionId);
        if (!q) continue;
        const list = answersByAttempt.get(ans.attemptId) ?? [];
        list.push({
          questionId: ans.questionId,
          prompt: q.prompt,
          options: q.options,
          selectedOptionIndex: ans.selectedOptionIndex,
          correctOptionIndex: q.correctOptionIndex,
          isCorrect: ans.isCorrect,
        });
        answersByAttempt.set(ans.attemptId, list);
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
        averagePercentage: aggregate?.averagePercentage ?? null,
        highestScore: aggregate?.highestScore ?? null,
        fastestDurationSeconds: aggregate?.fastestDurationSeconds ?? null,
      },
      leaderboard: mapRankings(rankingRows),
      participants: attemptRows.map((row) => ({
        attemptId: row.id,
        playerName: row.playerName,
        score: row.score,
        totalQuestions: row.totalQuestions,
        percentage: row.percentage,
        durationSeconds: row.durationSeconds,
        completedAt: row.completedAt.toISOString(),
        answers: answersByAttempt.get(row.id) ?? [],
      })),
      participantPagination: {
        page,
        pageSize: CREATOR_PARTICIPANT_PAGE_SIZE,
        totalParticipants: totalSubmissions,
        totalPages,
      },
    };
  } catch (error) {
    console.error("Failed to load creator dashboard:", error);
    throw new Error("Could not load dashboard right now.", { cause: error });
  }
}

export async function updateQuizAsCreator(
  slug: string,
  rawSessionToken: string | undefined,
  input: UpdateQuizInput,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(slug, rawSessionToken);
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  try {
    await db.transaction(async (tx) => {
      // Lock quiz row to prevent race conditions with concurrent first submission
      const [quizRow] = await tx
        .select()
        .from(quizzes)
        .where(and(eq(quizzes.id, session.quizId), isNull(quizzes.deletedAt)))
        .for("update")
        .limit(1);

      if (!quizRow) {
        throw new AppHttpError(404, "Quiz not found.");
      }

      if (
        input.questions !== undefined &&
        (quizRow.isLocked || quizRow.submissionCount > 0)
      ) {
        throw new AppHttpError(
          409,
          "Questions and answer keys are locked after the first submission.",
        );
      }

      await tx
        .update(quizzes)
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.creatorName !== undefined
            ? { creatorName: input.creatorName }
            : {}),
          ...(input.coverKey !== undefined ? { coverKey: input.coverKey } : {}),
          ...(input.isPublic !== undefined ? { isPublic: input.isPublic } : {}),
          ...(input.isClosed !== undefined ? { isClosed: input.isClosed } : {}),
          updatedAt: new Date(),
        })
        .where(eq(quizzes.id, quizRow.id));

      if (input.questions !== undefined) {
        await tx
          .delete(quizQuestions)
          .where(eq(quizQuestions.quizId, quizRow.id));
        await tx.insert(quizQuestions).values(
          input.questions.map((q, index) => ({
            quizId: quizRow.id,
            position: index,
            prompt: q.prompt,
            options: q.options,
            correctOptionIndex: q.correctOptionIndex,
            note: q.note?.trim() || null,
          })),
        );
      }
    });

    return getCreatorQuizDetails(slug, rawSessionToken);
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Failed to update quiz:", error);
    throw new Error("Could not update quiz right now.", { cause: error });
  }
}

export async function softDeleteQuizAsCreator(
  slug: string,
  rawSessionToken: string | undefined,
): Promise<void> {
  const session = await verifyCreatorSessionForSlug(slug, rawSessionToken);
  if (!session) {
    throw new AppHttpError(401, "Creator authorization required.");
  }

  try {
    const now = new Date();
    await db.transaction(async (tx) => {
      const [quizRow] = await tx
        .select({ id: quizzes.id })
        .from(quizzes)
        .where(
          and(eq(quizzes.id, session.quizId), isNull(quizzes.deletedAt)),
        )
        .for("update")
        .limit(1);
      if (!quizRow) {
        throw new AppHttpError(404, "Quiz not found.");
      }

      await tx
        .update(quizzes)
        .set({
          deletedAt: now,
          isPublic: false,
          isClosed: true,
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizRow.id));

      await tx
        .update(creatorSessions)
        .set({ revokedAt: now })
        .where(eq(creatorSessions.quizId, quizRow.id));
    });
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Failed to delete quiz:", error);
    throw new Error("Could not delete quiz right now.", { cause: error });
  }
}

export async function revokeCreatorSessionForSlug(
  slug: string,
  rawToken: string | undefined,
): Promise<void> {
  if (!rawToken) return;

  const [quizRow] = await db
    .select({ id: quizzes.id })
    .from(quizzes)
    .where(eq(quizzes.slug, slug))
    .limit(1);
  if (!quizRow) return;

  await db
    .update(creatorSessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(creatorSessions.tokenHash, hashToken(rawToken)),
        eq(creatorSessions.quizId, quizRow.id),
      ),
    );
}

export async function revokeAllCreatorSessions(
  rawToken: string | undefined,
): Promise<void> {
  if (!rawToken) return;

  await db
    .update(creatorSessions)
    .set({ revokedAt: new Date() })
    .where(eq(creatorSessions.tokenHash, hashToken(rawToken)));
}

/**
 * Records a server-authoritative start timestamp so participants cannot forge
 * submission durationSeconds to game leaderboard tie-breakers.
 */
export async function startPlaySession(
  slug: string,
  participantTokenHash: string,
): Promise<{
  startedAt: string | null;
  alreadySubmitted: boolean;
  isClosed: boolean;
}> {
  try {
    const [quizRow] = await db
      .select({
        id: quizzes.id,
        isClosed: quizzes.isClosed,
      })
      .from(quizzes)
      .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) {
      throw new AppHttpError(404, "Quiz not found.");
    }

    const [existingAttempt] = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(
        and(
          eq(attempts.quizId, quizRow.id),
          eq(attempts.participantTokenHash, participantTokenHash),
        ),
      )
      .limit(1);

    if (existingAttempt) {
      return {
        startedAt: null,
        alreadySubmitted: true,
        isClosed: quizRow.isClosed,
      };
    }

    if (quizRow.isClosed) {
      throw new AppHttpError(
        403,
        "This quiz is closed and no longer accepting submissions.",
      );
    }

    await db
      .insert(playSessions)
      .values({
        quizId: quizRow.id,
        participantTokenHash,
      })
      .onConflictDoNothing({
        target: [playSessions.quizId, playSessions.participantTokenHash],
      });

    const [sessionRow] = await db
      .select({ startedAt: playSessions.startedAt })
      .from(playSessions)
      .where(
        and(
          eq(playSessions.quizId, quizRow.id),
          eq(playSessions.participantTokenHash, participantTokenHash),
        ),
      )
      .limit(1);

    return {
      startedAt: sessionRow
        ? sessionRow.startedAt.toISOString()
        : new Date().toISOString(),
      alreadySubmitted: false,
      isClosed: false,
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error("Failed to start play session:", error);
    throw new Error("Could not start quiz right now.", { cause: error });
  }
}

export async function getParticipantOwnResult(
  slug: string,
  participantTokenHash: string | null,
): Promise<AttemptResultDto | null> {
  if (!participantTokenHash) return null;

  try {
    const [quizRow] = await db
      .select({ id: quizzes.id, slug: quizzes.slug })
      .from(quizzes)
      .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) return null;

    const [attemptRow] = await db
      .select()
      .from(attempts)
      .where(
        and(
          eq(attempts.quizId, quizRow.id),
          eq(attempts.participantTokenHash, participantTokenHash),
        ),
      )
      .limit(1);

    if (!attemptRow) return null;

    const questionRows = await db
      .select()
      .from(quizQuestions)
      .where(eq(quizQuestions.quizId, quizRow.id))
      .orderBy(asc(quizQuestions.position));

    const answerRows = await db
      .select()
      .from(attemptAnswers)
      .where(eq(attemptAnswers.attemptId, attemptRow.id));

    const answerByQuestionId = new Map(
      answerRows.map((a) => [a.questionId, a]),
    );

    return {
      attemptId: attemptRow.id,
      quizSlug: quizRow.slug,
      playerName: attemptRow.playerName,
      score: attemptRow.score,
      totalQuestions: attemptRow.totalQuestions,
      percentage: attemptRow.percentage,
      durationSeconds: attemptRow.durationSeconds,
      completedAt: attemptRow.completedAt.toISOString(),
      breakdown: questionRows
        .map((q) => {
          const ans = answerByQuestionId.get(q.id);
          if (!ans) return null;
          return {
            questionId: q.id,
            prompt: q.prompt,
            options: q.options,
            selectedOptionIndex: ans.selectedOptionIndex,
            correctOptionIndex: q.correctOptionIndex,
            isCorrect: ans.isCorrect,
            note: q.note,
          };
        })
        .filter((item): item is AttemptBreakdownItemDto => item !== null),
    };
  } catch (error) {
    console.error("Failed to load participant result:", error);
    throw new Error("Could not load your previous result.", { cause: error });
  }
}

export async function submitQuizAttempt(
  slug: string,
  participantTokenHash: string,
  input: SubmitAttemptInput,
): Promise<AttemptResultDto> {
  try {
    return await db.transaction(async (tx) => {
      // Lock quiz row atomically so first submission & lock transition are serialized
      const [quizRow] = await tx
        .select()
        .from(quizzes)
        .where(and(eq(quizzes.slug, slug), isNull(quizzes.deletedAt)))
        .for("update")
        .limit(1);

      if (!quizRow) {
        throw new AppHttpError(404, "Quiz not found.");
      }

      const [existingAttempt] = await tx
        .select({ id: attempts.id })
        .from(attempts)
        .where(
          and(
            eq(attempts.quizId, quizRow.id),
            eq(attempts.participantTokenHash, participantTokenHash),
          ),
        )
        .limit(1);

      if (existingAttempt) {
        throw new AppHttpError(
          409,
          "This browser has already submitted an attempt for this quiz.",
        );
      }

      if (quizRow.isClosed) {
        throw new AppHttpError(
          403,
          "This quiz is closed and no longer accepting submissions.",
        );
      }

      const [playSession] = await tx
        .select()
        .from(playSessions)
        .where(
          and(
            eq(playSessions.quizId, quizRow.id),
            eq(playSessions.participantTokenHash, participantTokenHash),
          ),
        )
        .limit(1);

      if (!playSession) {
        throw new AppHttpError(
          400,
          "Please start the quiz before submitting answers.",
        );
      }

      const questionRows = await tx
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quizRow.id))
        .orderBy(asc(quizQuestions.position));

      if (questionRows.length === 0) {
        throw new AppHttpError(400, "Quiz has no questions.");
      }

      const answersByQuestionId = new Map<string, number>();
      for (const ans of input.answers) {
        if (answersByQuestionId.has(ans.questionId)) {
          throw new AppHttpError(400, "Duplicate question answer detected.");
        }
        answersByQuestionId.set(ans.questionId, ans.selectedOptionIndex);
      }

      if (answersByQuestionId.size !== questionRows.length) {
        throw new AppHttpError(400, "Answer every question before submitting.");
      }

      let score = 0;
      const evaluated = questionRows.map((q) => {
        const selectedOptionIndex = answersByQuestionId.get(q.id);
        if (
          selectedOptionIndex === undefined ||
          selectedOptionIndex < 0 ||
          selectedOptionIndex >= q.options.length
        ) {
          throw new AppHttpError(400, "Invalid answer choice submitted.");
        }
        const isCorrect = selectedOptionIndex === q.correctOptionIndex;
        if (isCorrect) score += 1;
        return {
          question: q,
          selectedOptionIndex,
          isCorrect,
        };
      });

      const now = new Date();
      const durationSeconds = Math.max(
        1,
        Math.min(
          MAX_DURATION_SECONDS,
          Math.round((now.getTime() - playSession.startedAt.getTime()) / 1000),
        ),
      );
      const totalQuestions = questionRows.length;
      const percentage = Math.round((score / totalQuestions) * 100);
      const playerName = input.playerName?.trim() || generateGuestName();

      const [attemptRow] = await tx
        .insert(attempts)
        .values({
          quizId: quizRow.id,
          participantTokenHash,
          playerName,
          score,
          totalQuestions,
          percentage,
          durationSeconds,
        })
        .returning();

      await tx.insert(attemptAnswers).values(
        evaluated.map((item) => ({
          attemptId: attemptRow.id,
          questionId: item.question.id,
          selectedOptionIndex: item.selectedOptionIndex,
          isCorrect: item.isCorrect,
        })),
      );

      await tx
        .update(playSessions)
        .set({ submittedAt: now })
        .where(eq(playSessions.id, playSession.id));

      // Atomically lock questions & answer key on first submission
      await tx
        .update(quizzes)
        .set({
          isLocked: true,
          submissionCount: quizRow.submissionCount + 1,
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizRow.id));

      return {
        attemptId: attemptRow.id,
        quizSlug: quizRow.slug,
        playerName: attemptRow.playerName,
        score,
        totalQuestions,
        percentage,
        durationSeconds: attemptRow.durationSeconds,
        completedAt: attemptRow.completedAt.toISOString(),
        breakdown: evaluated.map((item) => ({
          questionId: item.question.id,
          prompt: item.question.prompt,
          options: item.question.options,
          selectedOptionIndex: item.selectedOptionIndex,
          correctOptionIndex: item.question.correctOptionIndex,
          isCorrect: item.isCorrect,
          note: item.question.note,
        })),
      };
    });
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    const pgCode =
      (error as { code?: string; cause?: { code?: string } })?.code ??
      (error as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      throw new AppHttpError(
        409,
        "This browser has already submitted an attempt for this quiz.",
      );
    }
    console.error("Failed to submit attempt:", error);
    throw new Error("Could not submit answers right now.", { cause: error });
  }
}
