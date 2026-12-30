import { and, asc, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  attemptAnswers,
  attempts,
  creatorSessions,
  quizQuestions,
  quizzes,
} from '../db/schema.ts';
import {
  SESSION_TTL_MS,
  generateGuestName,
  generateOpaqueToken,
  generateRecoveryCode,
  generateSlug,
  hashRecoveryCode,
  hashToken,
  verifyRecoveryCode,
} from './crypto.ts';
import type {
  CreateQuizInput,
  SubmitAttemptInput,
  UpdateQuizInput,
} from './validation.ts';

const MAX_RECOVERY_FAILURES = 5;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;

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
  isLocked: boolean;
  questionCount: number;
  submissionCount: number;
  createdAt: string;
}

export interface PublicQuizDto extends Omit<PublicQuizSummaryDto, 'questionCount'> {
  questions: PublicQuizQuestionDto[];
  alreadySubmitted: boolean;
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
  breakdown: Array<{
    questionId: string;
    prompt: string;
    options: string[];
    selectedOptionIndex: number;
    correctOptionIndex: number;
    isCorrect: boolean;
    note: string | null;
  }>;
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
  isLocked: boolean;
  submissionCount: number;
  createdAt: string;
  questions: Array<{
    id: string;
    position: number;
    prompt: string;
    options: string[];
    correctOptionIndex: number;
    note: string | null;
  }>;
}

function defaultCoverForCategory(category: string): 'hero' | 'weekend' | 'music' | 'food' {
  switch (category) {
    case 'Habits':
      return 'weekend';
    case 'Music':
      return 'music';
    case 'Food':
      return 'food';
    default:
      return 'hero';
  }
}

export async function createQuizInDb(input: CreateQuizInput): Promise<{
  quiz: PublicQuizSummaryDto;
  recoveryCode: string;
  creatorSessionToken: string;
  creatorSessionExpiresAt: Date;
}> {
  const recoveryCode = generateRecoveryCode();
  const recoveryCodeHash = await hashRecoveryCode(recoveryCode);
  const creatorSessionToken = generateOpaqueToken();
  const tokenHash = hashToken(creatorSessionToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  const description =
    input.description?.trim() ||
    `A ${input.questions.length}-question ${input.category.toLowerCase()} quiz created by ${input.creatorName}.`;
  const coverKey = input.coverKey ?? defaultCoverForCategory(input.category);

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
            locale: input.locale ?? 'en',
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

        await tx.insert(creatorSessions).values({
          quizId: quizRow.id,
          tokenHash,
          expiresAt,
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
      const pgCode = (error as { code?: string; cause?: { code?: string } })?.code ??
        (error as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505' && attempt < 2) {
        slug = generateSlug();
        continue;
      }
      console.error('Failed to create quiz:', error);
      throw new Error('Could not save quiz right now.', { cause: error });
    }
  }

  throw new Error('Could not generate a unique quiz link.');
}

export async function listPublicQuizzes(limitCount = 24): Promise<PublicQuizSummaryDto[]> {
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
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
        questionCount: sql<number>`count(${quizQuestions.id})::int`,
      })
      .from(quizzes)
      .leftJoin(quizQuestions, eq(quizQuestions.quizId, quizzes.id))
      .where(isNull(quizzes.deletedAt))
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
      isLocked: row.isLocked,
      submissionCount: row.submissionCount,
      questionCount: Number(row.questionCount),
      createdAt: row.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed to list public quizzes:', error);
    throw new Error('Could not load quizzes right now.', { cause: error });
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
      isLocked: quizRow.isLocked,
      submissionCount: quizRow.submissionCount,
      createdAt: quizRow.createdAt.toISOString(),
      questions: questionRows,
      alreadySubmitted,
    };
  } catch (error) {
    console.error('Failed to load public quiz:', error);
    throw new Error('Could not load quiz right now.', { cause: error });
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
    console.error('Failed to verify creator session:', error);
    throw new Error('Authorization check failed.', { cause: error });
  }
}

export async function authenticateCreatorWithRecoveryCode(
  slug: string,
  recoveryCode: string,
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
        .for('update')
        .limit(1);

      if (!quizRow) {
        return { kind: 'not_found' as const };
      }

      const now = new Date();
      if (quizRow.recoveryLockedUntil && quizRow.recoveryLockedUntil > now) {
        return { kind: 'locked' as const };
      }

      const ok = await verifyRecoveryCode(recoveryCode, quizRow.recoveryCodeHash);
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

        return lockUntil ? { kind: 'locked' as const } : { kind: 'invalid' as const };
      }

      await tx
        .update(quizzes)
        .set({
          recoveryFailedAttempts: 0,
          recoveryLockedUntil: null,
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizRow.id));

      const sessionToken = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

      await tx.insert(creatorSessions).values({
        quizId: quizRow.id,
        tokenHash: hashToken(sessionToken),
        expiresAt,
      });

      return { kind: 'ok' as const, sessionToken, expiresAt };
    });

    if (result.kind === 'not_found') {
      throw new AppHttpError(404, 'Quiz not found.');
    }
    if (result.kind === 'locked') {
      throw new AppHttpError(
        429,
        'Too many invalid recovery attempts. Try again in 15 minutes.',
      );
    }
    if (result.kind === 'invalid') {
      throw new AppHttpError(401, 'Invalid recovery code.');
    }

    return {
      sessionToken: result.sessionToken,
      expiresAt: result.expiresAt,
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error('Creator authentication failed:', error);
    throw new Error('Could not verify recovery code right now.', { cause: error });
  }
}

export async function getCreatorQuizDetails(
  slug: string,
  rawSessionToken: string | undefined,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(slug, rawSessionToken);
  if (!session) {
    throw new AppHttpError(401, 'Creator authorization required.');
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
        isLocked: quizzes.isLocked,
        submissionCount: quizzes.submissionCount,
        createdAt: quizzes.createdAt,
      })
      .from(quizzes)
      .where(and(eq(quizzes.id, session.quizId), isNull(quizzes.deletedAt)))
      .limit(1);

    if (!quizRow) {
      throw new AppHttpError(404, 'Quiz not found.');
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
      questions: questionRows,
    };
  } catch (error) {
    if (error instanceof AppHttpError) throw error;
    console.error('Failed to load creator quiz details:', error);
    throw new Error('Could not load quiz details.', { cause: error });
  }
}

export async function updateQuizAsCreator(
  slug: string,
  rawSessionToken: string | undefined,
  input: UpdateQuizInput,
): Promise<CreatorQuizDto> {
  const session = await verifyCreatorSessionForSlug(slug, rawSessionToken);
  if (!session) {
    throw new AppHttpError(401, 'Creator authorization required.');
  }

  try {
    await db.transaction(async (tx) => {
      // Lock quiz row to prevent race conditions with concurrent first submission
      const [quizRow] = await tx
        .select()
        .from(quizzes)
        .where(and(eq(quizzes.id, session.quizId), isNull(quizzes.deletedAt)))
        .for('update')
        .limit(1);

      if (!quizRow) {
        throw new AppHttpError(404, 'Quiz not found.');
      }

      if (input.questions !== undefined && (quizRow.isLocked || quizRow.submissionCount > 0)) {
        throw new AppHttpError(
          409,
          'Questions and answer keys are locked after the first submission.',
        );
      }

      await tx
        .update(quizzes)
        .set({
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.creatorName !== undefined ? { creatorName: input.creatorName } : {}),
          ...(input.coverKey !== undefined ? { coverKey: input.coverKey } : {}),
          updatedAt: new Date(),
        })
        .where(eq(quizzes.id, quizRow.id));

      if (input.questions !== undefined) {
        await tx.delete(quizQuestions).where(eq(quizQuestions.quizId, quizRow.id));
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
    console.error('Failed to update quiz:', error);
    throw new Error('Could not update quiz right now.', { cause: error });
  }
}

export async function revokeCreatorSessionToken(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  try {
    await db
      .update(creatorSessions)
      .set({ revokedAt: new Date() })
      .where(eq(creatorSessions.tokenHash, hashToken(rawToken)));
  } catch (error) {
    console.error('Failed to revoke creator session:', error);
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
        .for('update')
        .limit(1);

      if (!quizRow) {
        throw new AppHttpError(404, 'Quiz not found.');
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
          'This browser has already submitted an attempt for this quiz.',
        );
      }

      const questionRows = await tx
        .select()
        .from(quizQuestions)
        .where(eq(quizQuestions.quizId, quizRow.id))
        .orderBy(asc(quizQuestions.position));

      if (questionRows.length === 0) {
        throw new AppHttpError(400, 'Quiz has no questions.');
      }

      const answersByQuestionId = new Map<string, number>();
      for (const ans of input.answers) {
        if (answersByQuestionId.has(ans.questionId)) {
          throw new AppHttpError(400, 'Duplicate question answer detected.');
        }
        answersByQuestionId.set(ans.questionId, ans.selectedOptionIndex);
      }

      if (answersByQuestionId.size !== questionRows.length) {
        throw new AppHttpError(400, 'Answer every question before submitting.');
      }

      let score = 0;
      const evaluated = questionRows.map((q) => {
        const selectedOptionIndex = answersByQuestionId.get(q.id);
        if (
          selectedOptionIndex === undefined ||
          selectedOptionIndex < 0 ||
          selectedOptionIndex >= q.options.length
        ) {
          throw new AppHttpError(400, 'Invalid answer choice submitted.');
        }
        const isCorrect = selectedOptionIndex === q.correctOptionIndex;
        if (isCorrect) score += 1;
        return {
          question: q,
          selectedOptionIndex,
          isCorrect,
        };
      });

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
          durationSeconds: input.durationSeconds,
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

      // Atomically lock questions & answer key on first submission
      await tx
        .update(quizzes)
        .set({
          isLocked: true,
          submissionCount: quizRow.submissionCount + 1,
          updatedAt: new Date(),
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
    if (pgCode === '23505') {
      throw new AppHttpError(
        409,
        'This browser has already submitted an attempt for this quiz.',
      );
    }
    console.error('Failed to submit attempt:', error);
    throw new Error('Could not submit answers right now.', { cause: error });
  }
}
