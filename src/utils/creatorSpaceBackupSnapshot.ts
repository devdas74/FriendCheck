import {
  ApiError,
  apiCreatorSpaceRestore,
  apiGetCreatorDashboard,
  apiGetCreatorSpace,
  apiListPersonalAttempts,
  apiListSpaceQuizzes,
} from "./api.ts";
import {
  clearActiveBackupRestore,
  loadActiveBackupRestore,
  loadAttempts,
  loadCustomQuizzes,
  loadSavedPlayerName,
  replaceAttempts,
  saveActiveBackupRestore,
  saveCustomQuizzes,
  savePlayerName,
} from "./storage.ts";
import {
  validateCreatorSpaceBackupSnapshot,
  type CreatorSpaceBackupSnapshot,
} from "../shared/creatorSpaceBackupSnapshot.ts";
import type { Quiz, QuizAttempt } from "../types.ts";
import {
  apiGetCreatorSpaceSyncState,
  apiRestoreCreatorSpaceTombstones,
} from "./creatorSpaceSyncApi.ts";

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
    ...(quiz.revision === undefined
      ? {
          recordVersion: Math.max(
            1,
            Date.parse(quiz.updatedAt ?? quiz.createdAt) || 1,
          ),
        }
      : { revision: quiz.revision }),
    ...(quiz.coverKey === undefined ? {} : { coverKey: quiz.coverKey }),
    ...(quiz.locale === undefined ? {} : { locale: quiz.locale }),
  };
}

function backupLocalQuiz(quiz: Quiz): Record<string, unknown> {
  return {
    ...backupQuiz(quiz),
    recordVersion: Math.max(
      1,
      Date.parse(quiz.updatedAt ?? quiz.createdAt) || 1,
    ),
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

  const syncState = await apiGetCreatorSpaceSyncState({ pageSize: 1 });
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
      participants: participants.map((participant) => ({
        attemptId: participant.attemptId,
        playerName: participant.playerName,
        score: participant.score,
        totalQuestions: participant.totalQuestions,
        percentage: participant.percentage,
        durationSeconds: participant.durationSeconds,
        completedAt: participant.completedAt,
        answers: participant.answers.map((answer) => ({
          questionId: answer.questionId,
          selectedOptionIndex: answer.selectedOptionIndex,
        })),
      })),
    });
  }

  const personalAttempts: Array<Record<string, unknown>> = [];
  let cursor = 0;
  let snapshotCursor: number | undefined;
  let hasMore = true;
  while (hasMore) {
    if (!auth.space.preferences.syncPersonalHistory) break;
    const page = await apiListPersonalAttempts(cursor, snapshotCursor);
    snapshotCursor ??= page.snapshotCursor;
    personalAttempts.push(...page.attempts.map((attempt) => ({ ...attempt })));
    if (page.hasMore && page.nextCursor <= cursor) {
      throw new Error("Personal history export cursor did not advance.");
    }
    cursor = page.nextCursor;
    hasMore = page.hasMore;
  }

  const candidate = {
    schemaVersion: 2 as const,
    createdAt: new Date().toISOString(),
    sourceSpaceId: auth.space.id,
    preferences: {
      defaultCreatorName: auth.space.preferences.defaultCreatorName,
      locale: auth.space.preferences.locale,
      defaultIsPublic: auth.space.preferences.defaultIsPublic,
      syncPersonalHistory: auth.space.preferences.syncPersonalHistory,
    },
    syncMetadata: {
      preferencesRevision: syncState.space.revision,
    },
    localData: {
      quizzes: loadCustomQuizzes().map(backupLocalQuiz),
      attempts: loadAttempts(),
      playerName: loadSavedPlayerName(),
    },
    creatorSpaceData: {
      quizzes: ownedQuizzes,
      personalAttempts: auth.space.preferences.syncPersonalHistory
        ? personalAttempts
        : [],
      deletedQuizzes: syncState.tombstones.map((item) => ({
        quizId: item.quizId,
        slug: item.slug,
        revision: item.revision,
        deletedAt: item.deletedAt,
      })),
    },
  };
  const fingerprintInput = {
    sourceSpaceId: candidate.sourceSpaceId,
    preferences: candidate.preferences,
    localData: candidate.localData,
    creatorSpaceData: candidate.creatorSpaceData,
  };
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(stableStringify(fingerprintInput)),
  );
  const snapshotFingerprint = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return validateCreatorSpaceBackupSnapshot({
    ...candidate,
    syncMetadata: {
      ...candidate.syncMetadata,
      snapshotFingerprint,
    },
  });
}

async function restoreSnapshotTombstones(
  snapshot: CreatorSpaceBackupSnapshot,
): Promise<void> {
  const tombstones = snapshot.creatorSpaceData.deletedQuizzes;
  for (let offset = 0; offset < tombstones.length; offset += 25) {
    await apiRestoreCreatorSpaceTombstones(
      tombstones.slice(offset, offset + 25),
    );
  }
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

interface LocalRestorePlan {
  originalQuizzes: Quiz[];
  originalAttempts: QuizAttempt[];
  originalPlayerName: string;
  mergedQuizzes: Quiz[];
  mergedAttempts: QuizAttempt[];
  nextPlayerName: string;
  preservedPlayerName: boolean;
}

function prepareLocalRestore(
  snapshot: CreatorSpaceBackupSnapshot,
): LocalRestorePlan {
  const originalQuizzes = loadCustomQuizzes();
  const originalAttempts = loadAttempts();
  const originalPlayerName = loadSavedPlayerName();
  const quizzesById = new Map(originalQuizzes.map((quiz) => [quiz.id, quiz]));

  for (const incoming of snapshot.localData.quizzes) {
    const existing = quizzesById.get(incoming.id);
    if (existing) {
      const existingBackup = backupLocalQuiz(existing);
      const existingVersion = Number(existingBackup.recordVersion ?? 1);
      const incomingVersion = Number(
        incoming.recordVersion ??
          Math.max(1, Date.parse(incoming.updatedAt ?? incoming.createdAt) || 1),
      );
      const { recordVersion: _existingVersion, ...existingContent } =
        existingBackup as Record<string, unknown>;
      const { recordVersion: _incomingVersion, ...incomingContent } =
        incoming as Record<string, unknown>;
      const sameContent =
        stableStringify(existingContent) === stableStringify(incomingContent);
      if (incomingVersion > existingVersion) {
        const { recordVersion: _recordVersion, ...incomingQuiz } = incoming;
        quizzesById.set(incoming.id, {
          ...incomingQuiz,
          questionCount: incoming.questions.length,
          isStarter: false,
        });
      } else if (incomingVersion === existingVersion && !sameContent) {
        throw new Error(
          `Local quiz ID conflict: "${incoming.title}" has different content at the same local revision. Existing data was not changed.`,
        );
      }
      continue;
    }
    const { recordVersion: _recordVersion, ...incomingQuiz } = incoming;
    quizzesById.set(incoming.id, {
      ...incomingQuiz,
      questionCount: incoming.questions.length,
      isStarter: false,
    });
  }

  const attemptsById = new Map(
    originalAttempts.map((attempt) => [attempt.id, attempt]),
  );
  for (const incoming of snapshot.localData.attempts) {
    const existing = attemptsById.get(incoming.id);
    if (existing) {
      if (stableStringify(existing) !== stableStringify(incoming)) {
        throw new Error(
          "Local attempt ID conflict. Existing history was not changed.",
        );
      }
      continue;
    }
    attemptsById.set(incoming.id, incoming);
  }

  const nextPlayerName =
    originalPlayerName.trim() || snapshot.localData.playerName.trim();
  return {
    originalQuizzes,
    originalAttempts,
    originalPlayerName,
    mergedQuizzes: Array.from(quizzesById.values()),
    mergedAttempts: Array.from(attemptsById.values()),
    nextPlayerName,
    preservedPlayerName:
      Boolean(originalPlayerName.trim()) &&
      Boolean(snapshot.localData.playerName.trim()) &&
      originalPlayerName.trim() !== snapshot.localData.playerName.trim(),
  };
}

function applyLocalRestore(plan: LocalRestorePlan): void {
  if (!saveCustomQuizzes(plan.mergedQuizzes)) {
    throw new Error(
      "Could not save local quizzes. Free device storage and retry.",
    );
  }
  if (!replaceAttempts(plan.mergedAttempts)) {
    saveCustomQuizzes(plan.originalQuizzes);
    throw new Error(
      "Could not save local attempt history. Free device storage and retry.",
    );
  }
  if (
    plan.nextPlayerName !== plan.originalPlayerName &&
    !savePlayerName(plan.nextPlayerName)
  ) {
    replaceAttempts(plan.originalAttempts);
    saveCustomQuizzes(plan.originalQuizzes);
    throw new Error(
      "Could not save the player name. Existing local data was restored.",
    );
  }
}

export function applyCreatorSpaceBackupLocalData(
  input: CreatorSpaceBackupSnapshot,
): { preservedPlayerName: boolean } {
  const snapshot = validateCreatorSpaceBackupSnapshot(input);
  const plan = prepareLocalRestore(snapshot);
  applyLocalRestore(plan);
  return { preservedPlayerName: plan.preservedPlayerName };
}

async function snapshotFingerprint(
  snapshot: CreatorSpaceBackupSnapshot,
): Promise<string> {
  const bytes = new TextEncoder().encode(stableStringify(snapshot));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
}

type RestoreManifestItem =
  | {
      kind: "quiz";
      quiz: CreatorSpaceBackupSnapshot["creatorSpaceData"]["quizzes"][number]["quiz"];
      expectedParticipantCount: number;
    }
  | {
      kind: "attempt";
      id: string;
      sourceQuizId: string;
      participant: CreatorSpaceBackupSnapshot["creatorSpaceData"]["quizzes"][number]["participants"][number];
    }
  | {
      kind: "personal_attempt";
      id: string;
      quizId: string;
      attempt: CreatorSpaceBackupSnapshot["creatorSpaceData"]["personalAttempts"][number];
    };

function splitManifestItems(
  items: RestoreManifestItem[],
): RestoreManifestItem[][] {
  const chunks: RestoreManifestItem[][] = [];
  let current: RestoreManifestItem[] = [];
  const placeholderId = "00000000-0000-4000-8000-000000000000";
  for (const item of items) {
    const candidate = [...current, item];
    const body = {
      operation: "manifest",
      restoreId: placeholderId,
      chunkIndex: 9999,
      items: candidate,
    };
    const size = new TextEncoder().encode(JSON.stringify(body)).byteLength;
    if (candidate.length > 50 || size > 28 * 1024) {
      if (current.length === 0) {
        throw new Error(
          "A quiz record is too large for the safe restore request limit.",
        );
      }
      chunks.push(current);
      current = [item];
      const singleSize = new TextEncoder().encode(
        JSON.stringify({
          operation: "manifest",
          restoreId: placeholderId,
          chunkIndex: 9999,
          items: current,
        }),
      ).byteLength;
      if (singleSize > 28 * 1024) {
        throw new Error(
          "A quiz record is too large for the safe restore request limit.",
        );
      }
    } else {
      current = candidate;
    }
  }
  if (current.length > 0 || chunks.length === 0) chunks.push(current);
  return chunks;
}

export interface CreatorSpaceBackupRestoreProgress {
  phase: string;
  completed: number;
  total: number;
}

export async function restoreCreatorSpaceBackupSnapshot(
  input: unknown,
  options: {
    skipPreferences?: boolean;
    onProgress?: (progress: CreatorSpaceBackupRestoreProgress) => void;
    confirmAfterPreflight?: (preview: {
      mode: "same_space" | "clone";
      quizCount: number;
      participantCount: number;
      personalAttemptCount: number;
    }) => boolean | Promise<boolean>;
  } = {},
): Promise<{
  mode: "same_space" | "clone";
  restoredQuizzes: Array<{ sourceQuizId: string; slug: string }>;
  preferencesRestored: boolean;
  preservedPlayerName: boolean;
  cancelled?: boolean;
}> {
  const snapshot = validateCreatorSpaceBackupSnapshot(input);
  const fingerprint = await snapshotFingerprint(snapshot);
  const localPlan = prepareLocalRestore(snapshot);
  const manifestItems: RestoreManifestItem[] = [];

  for (const item of snapshot.creatorSpaceData.quizzes) {
    manifestItems.push({
      kind: "quiz",
      quiz: item.quiz,
      expectedParticipantCount: item.participants.length,
    });
    for (const participant of item.participants) {
      manifestItems.push({
        kind: "attempt",
        id: participant.attemptId,
        sourceQuizId: item.quiz.id,
        participant,
      });
    }
  }
  for (const attempt of snapshot.creatorSpaceData.personalAttempts) {
    manifestItems.push({
      kind: "personal_attempt",
      id: attempt.id,
      quizId: attempt.quizId,
      attempt,
    });
  }
  const manifestChunks = splitManifestItems(manifestItems);

  let active = loadActiveBackupRestore();
  let restoreId: string;
  let mode: "same_space" | "clone";

  if (active) {
    if (active.fingerprint !== fingerprint) {
      throw new Error(
        "A different backup restore is already in progress. Resume or cancel it before starting another backup.",
      );
    }
    restoreId = active.restoreId;
    const existingStatus = await apiCreatorSpaceRestore<{
      status: string;
      mode: "same_space" | "clone";
      snapshotHash: string;
      preferencesRestored: boolean;
    }>({ operation: "status", restoreId });
    if (existingStatus.snapshotHash !== fingerprint) {
      throw new Error(
        "This restore session belongs to a different backup. Cancel it before continuing.",
      );
    }
    mode = existingStatus.mode;
    if (existingStatus.status === "completed") {
      await restoreSnapshotTombstones(snapshot);
      applyLocalRestore(localPlan);
      clearActiveBackupRestore();
      return {
        mode,
        restoredQuizzes: [],
        preferencesRestored: existingStatus.preferencesRestored,
        preservedPlayerName: localPlan.preservedPlayerName,
      };
    }
    if (existingStatus.status === "failed") {
      throw new Error(
        "The restore preflight found a conflict. Cancel this restore before retrying.",
      );
    }
  } else {
    const activeResult = await apiCreatorSpaceRestore<{
      active: {
        restoreId: string;
        status: string;
        mode: "same_space" | "clone";
        snapshotHash: string;
      } | null;
      recentCompleted: Array<{
        restoreId: string;
        mode: "same_space" | "clone";
        snapshotHash: string;
        preferencesRestored: boolean;
      }>;
    }>({ operation: "active-status" });

    if (activeResult.active) {
      if (activeResult.active.snapshotHash !== fingerprint) {
        throw new Error(
          "Another backup restore is already in progress in this Creator Space. Cancel it before starting a different backup.",
        );
      }
      restoreId = activeResult.active.restoreId;
      mode = activeResult.active.mode;
      if (!saveActiveBackupRestore({ restoreId, fingerprint })) {
        throw new Error(
          "Could not save the active restore reference on this device.",
        );
      }
    } else {
      const completedMatch = activeResult.recentCompleted.find(
        (item) => item.snapshotHash === fingerprint,
      );
      if (completedMatch) {
        mode = completedMatch.mode;
        await restoreSnapshotTombstones(snapshot);
        applyLocalRestore(localPlan);
        return {
          mode,
          restoredQuizzes: [],
          preferencesRestored: completedMatch.preferencesRestored,
          preservedPlayerName: localPlan.preservedPlayerName,
        };
      }
      const begun = await apiCreatorSpaceRestore<{
        restoreId: string;
        mode: "same_space" | "clone";
      }>({
        operation: "begin",
        sourceSpaceId: snapshot.sourceSpaceId,
        expectedQuizCount: snapshot.creatorSpaceData.quizzes.length,
        expectedQuestionCount: snapshot.creatorSpaceData.quizzes.reduce(
          (total, item) => total + item.quiz.questions.length,
          0,
        ),
        expectedAttemptCount: snapshot.creatorSpaceData.quizzes.reduce(
          (total, item) => total + item.participants.length,
          0,
        ),
        expectedPersonalAttemptCount:
          snapshot.creatorSpaceData.personalAttempts.length,
        expectedManifestChunks: manifestChunks.length,
        snapshotHash: fingerprint,
        preferences: snapshot.preferences,
      });
      restoreId = begun.restoreId;
      mode = begun.mode;
      active = { restoreId, fingerprint };
      if (!saveActiveBackupRestore(active)) {
        await apiCreatorSpaceRestore({ operation: "abort", restoreId });
        throw new Error(
          "Could not save the restore session locally. No live records were changed.",
        );
      }
    }
  }

  let status = await apiCreatorSpaceRestore<{
    status: string;
    mode: "same_space" | "clone";
    snapshotHash: string;
    receivedManifestChunks: number;
  }>({ operation: "status", restoreId });
  mode = status.mode;

  if (status.status === "staging") {
    for (let index = 0; index < manifestChunks.length; index += 1) {
      await apiCreatorSpaceRestore({
        operation: "manifest",
        restoreId,
        chunkIndex: index,
        items: manifestChunks[index]!,
      });
      options.onProgress?.({
        phase: "Preparing restore",
        completed: index + 1,
        total: manifestChunks.length,
      });
    }
    status = await apiCreatorSpaceRestore<{
      status: string;
      mode: "same_space" | "clone";
      snapshotHash: string;
      receivedManifestChunks: number;
    }>({
      operation: "status",
      restoreId,
    });
  }

  while (status.status === "staging" || status.status === "preflighting") {
    const result = await apiCreatorSpaceRestore<{
      status: string;
      processed: number;
      total: number;
    }>({ operation: "preflight", restoreId });
    options.onProgress?.({
      phase: "Checking conflicts",
      completed: result.processed,
      total: result.total,
    });
    status = await apiCreatorSpaceRestore<{
      status: string;
      mode: "same_space" | "clone";
      snapshotHash: string;
      receivedManifestChunks: number;
    }>({
      operation: "status",
      restoreId,
    });
  }

  if (status.status !== "preflighted" && status.status !== "restoring") {
    throw new Error("The backup restore is not in a resumable state.");
  }

  if (
    options.confirmAfterPreflight &&
    !(await options.confirmAfterPreflight({
      mode,
      quizCount: snapshot.creatorSpaceData.quizzes.length,
      participantCount: snapshot.creatorSpaceData.quizzes.reduce(
        (total, item) => total + item.participants.length,
        0,
      ),
      personalAttemptCount: snapshot.creatorSpaceData.personalAttempts.length,
    }))
  ) {
    await apiCreatorSpaceRestore({ operation: "abort", restoreId });
    clearActiveBackupRestore();
    return {
      mode,
      restoredQuizzes: [],
      preferencesRestored: false,
      preservedPlayerName: localPlan.preservedPlayerName,
      cancelled: true,
    };
  }

  const restoredQuizzes: Array<{ sourceQuizId: string; slug: string }> = [];
  for (
    let index = 0;
    index < snapshot.creatorSpaceData.quizzes.length;
    index += 1
  ) {
    const item = snapshot.creatorSpaceData.quizzes[index]!;
    const created = await apiCreatorSpaceRestore<{
      quizId: string;
      slug: string;
    }>({
      operation: "restore-quiz",
      restoreId,
      sourceQuizId: item.quiz.id,
    });
    restoredQuizzes.push({ sourceQuizId: item.quiz.id, slug: created.slug });

    for (let offset = 0; offset < item.participants.length; offset += 25) {
      const compact = item.participants
        .slice(offset, offset + 25)
        .map((participant) => ({
          id: participant.attemptId,
          playerName: participant.playerName,
          score: participant.score,
          totalQuestions: participant.totalQuestions,
          percentage: participant.percentage,
          durationSeconds: Math.max(1, participant.durationSeconds),
          completedAt: participant.completedAt,
          answers: participant.answers.map((answer) => ({
            questionId: answer.questionId,
            selectedOptionIndex: answer.selectedOptionIndex,
          })),
        }));
      await apiCreatorSpaceRestore({
        operation: "restore-attempts",
        restoreId,
        sourceQuizId: item.quiz.id,
        attempts: compact,
      });
    }
    options.onProgress?.({
      phase: "Restoring quizzes",
      completed: index + 1,
      total: snapshot.creatorSpaceData.quizzes.length,
    });
  }

  const personalAttempts = snapshot.creatorSpaceData.personalAttempts;
  for (let offset = 0; offset < personalAttempts.length; offset += 25) {
    await apiCreatorSpaceRestore({
      operation: "restore-personal-history",
      restoreId,
      attempts: personalAttempts.slice(offset, offset + 25),
    });
    options.onProgress?.({
      phase: "Restoring personal history",
      completed: Math.min(offset + 25, personalAttempts.length),
      total: personalAttempts.length,
    });
  }

  const completed = await apiCreatorSpaceRestore<{
    completed: boolean;
    preferencesRestored: boolean;
  }>({
    operation: "complete",
    restoreId,
    skipPreferences: options.skipPreferences ?? false,
  });
  await restoreSnapshotTombstones(snapshot);
  applyLocalRestore(localPlan);
  clearActiveBackupRestore();
  return {
    mode,
    restoredQuizzes,
    preferencesRestored: completed.preferencesRestored,
    preservedPlayerName: localPlan.preservedPlayerName,
  };
}

export async function abortActiveCreatorSpaceBackupRestore(): Promise<void> {
  const local = loadActiveBackupRestore();
  const active = local
    ? { restoreId: local.restoreId }
    : (
        await apiCreatorSpaceRestore<{
          active: { restoreId: string } | null;
        }>({ operation: "active-status" })
      ).active;
  if (!active) {
    clearActiveBackupRestore();
    return;
  }

  let status: { status: string };
  try {
    status = await apiCreatorSpaceRestore<{ status: string }>({
      operation: "status",
      restoreId: active.restoreId,
    });
  } catch (error) {
    if (
      error instanceof ApiError &&
      (error.status === 404 || error.status === 410)
    ) {
      clearActiveBackupRestore();
      return;
    }
    throw error;
  }
  if (status.status === "completed") {
    throw new Error(
      "The server restore is already complete. Retry the same backup to finish saving local data.",
    );
  }
  await apiCreatorSpaceRestore({
    operation: "abort",
    restoreId: active.restoreId,
  });
  clearActiveBackupRestore();
}
