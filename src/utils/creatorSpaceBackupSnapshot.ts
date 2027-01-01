import {
  apiGetCreatorDashboard,
  apiGetCreatorSpace,
  apiListPersonalAttempts,
  apiListSpaceQuizzes,
} from "./api.ts";
import {
  loadAttempts,
  loadCustomQuizzes,
  loadSavedPlayerName,
} from "./storage.ts";
import {
  validateCreatorSpaceBackupSnapshot,
  type CreatorSpaceBackupSnapshot,
} from "../shared/creatorSpaceBackupSnapshot.ts";
import type { Quiz } from "../types.ts";

function backupQuiz(quiz: Quiz): Record<string, unknown> {
  return {
    id: quiz.id,
    ...(quiz.slug ? { slug: quiz.slug } : {}),
    title: quiz.title,
    description: quiz.description,
    category: quiz.category,
    creatorName: quiz.creatorName,
    createdAt: quiz.createdAt,
    ...(quiz.updatedAt ? { updatedAt: quiz.updatedAt } : {}),
    questions: quiz.questions.map((question) => ({
      id: question.id,
      prompt: question.prompt,
      options: question.options,
      ...(question.correctIndex === undefined
        ? {}
        : { correctIndex: question.correctIndex }),
      ...(question.note === undefined ? {} : { note: question.note }),
    })),
    ...(quiz.isPublic === undefined ? {} : { isPublic: quiz.isPublic }),
    ...(quiz.isClosed === undefined ? {} : { isClosed: quiz.isClosed }),
    ...(quiz.isLocked === undefined ? {} : { isLocked: quiz.isLocked }),
    ...(quiz.revision === undefined ? {} : { revision: quiz.revision }),
    ...(quiz.coverKey === undefined ? {} : { coverKey: quiz.coverKey }),
    ...(quiz.locale === undefined ? {} : { locale: quiz.locale }),
  };
}

function assertCompleteAnswerKeys(quiz: Quiz): void {
  if (
    quiz.questions.length === 0 ||
    quiz.questions.some(
      (question) =>
        !Number.isInteger(question.correctIndex) ||
        (question.correctIndex ?? -1) < 0 ||
        (question.correctIndex ?? 99) >= question.options.length,
    )
  ) {
    throw new Error(
      `Could not export the answer key for "${quiz.title}". No backup was created.`,
    );
  }
}

export async function createCreatorSpaceBackupSnapshot(): Promise<CreatorSpaceBackupSnapshot> {
  const auth = await apiGetCreatorSpace();
  if (!auth.authenticated || !auth.space) {
    throw new Error(
      "Connect or recover your Creator Space before backing it up.",
    );
  }

  const summaries = await apiListSpaceQuizzes();
  const ownedQuizzes: Array<{
    quiz: Record<string, unknown>;
    participants: Array<Record<string, unknown>>;
  }> = [];

  for (const summary of summaries) {
    if (!summary.slug) {
      throw new Error(
        "A Creator Space quiz is missing its share link. No backup was created.",
      );
    }
    const firstPage = await apiGetCreatorDashboard(summary.slug, 1);
    assertCompleteAnswerKeys(firstPage.quiz);

    const participants = [...firstPage.participants];
    const totalPages = firstPage.participantPagination.totalPages;
    for (let page = 2; page <= totalPages; page += 1) {
      const nextPage = await apiGetCreatorDashboard(summary.slug, page);
      if (
        nextPage.participantPagination.totalParticipants !==
        firstPage.participantPagination.totalParticipants
      ) {
        throw new Error(
          `Participant history changed while exporting "${summary.title}". Retry the backup.`,
        );
      }
      participants.push(...nextPage.participants);
    }
    if (
      participants.length !== firstPage.participantPagination.totalParticipants
    ) {
      throw new Error(
        `Could not retrieve all participant results for "${summary.title}". No backup was created.`,
      );
    }

    ownedQuizzes.push({
      quiz: backupQuiz(firstPage.quiz),
      participants,
    });
  }

  const personalAttempts: Array<Record<string, unknown>> = [];
  let cursor = 0;
  let snapshotCursor: number | undefined;
  let hasMore = true;
  while (hasMore) {
    const page = await apiListPersonalAttempts(cursor, snapshotCursor);
    snapshotCursor ??= page.snapshotCursor;
    personalAttempts.push(...page.attempts);
    if (page.hasMore && page.nextCursor <= cursor) {
      throw new Error("Personal history export cursor did not advance.");
    }
    cursor = page.nextCursor;
    hasMore = page.hasMore;
  }

  const candidate = {
    schemaVersion: 1 as const,
    createdAt: new Date().toISOString(),
    sourceSpaceId: auth.space.id,
    preferences: {
      defaultCreatorName: auth.space.preferences.defaultCreatorName,
      locale: auth.space.preferences.locale,
      defaultIsPublic: auth.space.preferences.defaultIsPublic,
      syncPersonalHistory: auth.space.preferences.syncPersonalHistory,
    },
    localData: {
      quizzes: loadCustomQuizzes().map(backupQuiz),
      attempts: loadAttempts(),
      playerName: loadSavedPlayerName(),
    },
    creatorSpaceData: {
      quizzes: ownedQuizzes,
      personalAttempts,
    },
  };

  return validateCreatorSpaceBackupSnapshot(candidate);
}
