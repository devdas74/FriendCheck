import {
  decryptCreatorSpaceBackup,
  encryptCreatorSpaceBackup,
} from "../shared/creatorSpaceBackup.ts";
import {
  validateCreatorSpaceBackupSnapshot,
  type CreatorSpaceBackupSnapshot,
} from "../shared/creatorSpaceBackupSnapshot.ts";
import {
  assertSameCreatorSpace,
  planCreatorSpaceSync,
  type SyncDecision,
  type SyncSideState,
  type VersionedSyncRecord,
} from "../shared/creatorSpaceSync.ts";
import {
  apiAcknowledgeDriveTombstones,
  apiAcquireCreatorSpaceSyncLease,
  apiGetCreatorSpaceSyncState,
  apiApplyCreatorSpaceSyncParticipants,
  apiApplyCreatorSpaceSyncPersonalAttempts,
  apiApplyCreatorSpaceSyncPreferences,
  apiApplyCreatorSpaceSyncQuiz,
  apiLockCreatorSpaceSyncQuiz,
  apiReleaseCreatorSpaceSyncLease,
  apiRenewCreatorSpaceSyncLease,
  apiRestoreCreatorSpaceTombstones,
} from "./creatorSpaceSyncApi.ts";
import {
  downloadCreatorSpaceBackupFromDrive,
  uploadCreatorSpaceBackupToDrive,
} from "./googleDriveBackup.ts";
import {
  applyCreatorSpaceBackupLocalData,
  createCreatorSpaceBackupSnapshot,
  restoreCreatorSpaceBackupSnapshot,
} from "./creatorSpaceBackupSnapshot.ts";

export interface CreatorSpaceSyncProgress {
  phase: string;
  completed?: number;
  total?: number;
}

export interface CreatorSpaceSyncOptions {
  onProgress?: (progress: CreatorSpaceSyncProgress) => void;
  confirmRestore?: (summary: {
    mode: "same_space" | "clone";
    quizCount: number;
    participantCount: number;
    personalAttemptCount: number;
  }) => boolean | Promise<boolean>;
}

export interface CreatorSpaceSyncResult {
  status: "synchronized" | "already_synchronized" | "conflict";
  decisions: SyncDecision[];
  conflicts: SyncDecision[];
  uploaded: boolean;
  fileVersion: string;
  modifiedTime: string;
  restoredQuizCount: number;
}

async function fingerprint(value: unknown): Promise<string> {
  const serialized = stableStringify(value);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(serialized),
  );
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

async function snapshotContentFingerprint(
  snapshot: CreatorSpaceBackupSnapshot,
): Promise<string> {
  return fingerprint({
    schemaVersion: snapshot.schemaVersion,
    createdAt: snapshot.createdAt,
    sourceSpaceId: snapshot.sourceSpaceId,
    preferences: snapshot.preferences,
    localData: snapshot.localData,
    creatorSpaceData: snapshot.creatorSpaceData,
  });
}

function asRecord(
  id: string,
  revision: number,
  valueFingerprint: string,
  quizId?: string,
  slug?: string,
): VersionedSyncRecord {
  return {
    id,
    revision: Math.max(1, revision),
    fingerprint: valueFingerprint,
    ...(quizId ? { quizId } : {}),
    ...(slug ? { slug } : {}),
  };
}

function timestamp(value: string): number {
  const result = Date.parse(value);
  if (!Number.isFinite(result)) {
    throw new Error("The backup contains an invalid timestamp.");
  }
  return result;
}

async function snapshotToSyncState(
  snapshot: CreatorSpaceBackupSnapshot,
): Promise<SyncSideState> {
  const quizzes: VersionedSyncRecord[] = [];
  const participants: VersionedSyncRecord[] = [];
  const tombstones: SyncSideState["tombstones"] = [];
  const activeQuizIds = new Set(
    snapshot.creatorSpaceData.quizzes.map((item) => item.quiz.id),
  );
  if (
    snapshot.creatorSpaceData.deletedQuizzes.some((item) =>
      activeQuizIds.has(item.quizId),
    )
  ) {
    throw new Error(
      "The backup contains both an active quiz and a deletion marker for the same ID. Sync stopped to protect the Space.",
    );
  }

  for (const item of snapshot.creatorSpaceData.quizzes) {
    const quiz = item.quiz;
    if (
      !quiz.slug ||
      !quiz.revision ||
      quiz.questions.some((question) => question.correctIndex === undefined)
    ) {
      throw new Error(
        "A Creator Space quiz is missing its stable slug, revision, or answer-key metadata.",
      );
    }
    const quizFingerprint = await fingerprint({
      id: quiz.id,
      slug: quiz.slug,
      title: quiz.title,
      description: quiz.description,
      category: quiz.category,
      creatorName: quiz.creatorName,
      coverKey: quiz.coverKey ?? null,
      locale: quiz.locale ?? "en",
      isPublic: Boolean(quiz.isPublic),
      isClosed: Boolean(quiz.isClosed),
      revision: quiz.revision,
      createdAt: new Date(timestamp(quiz.createdAt)).toISOString(),
      updatedAt: new Date(
        timestamp(quiz.updatedAt ?? quiz.createdAt),
      ).toISOString(),
      questions: quiz.questions.map((question, index) => ({
        id: question.id,
        position: index,
        prompt: question.prompt,
        options: question.options,
        correctIndex: question.correctIndex,
        note: question.note ?? null,
      })),
    });
    quizzes.push(
      asRecord(quiz.id, quiz.revision, quizFingerprint, undefined, quiz.slug),
    );

    const questionMap = new Map(
      quiz.questions.map(
        (question) =>
          [
            question.id,
            {
              correctIndex: question.correctIndex,
              optionCount: question.options.length,
            },
          ] as const,
      ),
    );
    for (const participant of item.participants) {
      if (
        participant.answers.length !== quiz.questions.length ||
        participant.totalQuestions !== quiz.questions.length
      ) {
        throw new Error(
          "A participant result does not contain one answer for every quiz question.",
        );
      }
      const seenAnswers = new Set<string>();
      let calculatedScore = 0;
      for (const answer of participant.answers) {
        const question = questionMap.get(answer.questionId);
        if (
          !question ||
          seenAnswers.has(answer.questionId) ||
          answer.selectedOptionIndex >= question.optionCount
        ) {
          throw new Error(
            "A participant result contains an invalid or duplicate answer.",
          );
        }
        seenAnswers.add(answer.questionId);
        if (answer.selectedOptionIndex === question.correctIndex) {
          calculatedScore += 1;
        }
      }
      if (
        calculatedScore !== participant.score ||
        Math.round((calculatedScore / participant.totalQuestions) * 100) !==
          participant.percentage
      ) {
        throw new Error(
          "A participant result score does not match its quiz answer key.",
        );
      }
      const participantFingerprint = await fingerprint({
        id: participant.attemptId,
        quizId: quiz.id,
        playerName: participant.playerName,
        score: participant.score,
        totalQuestions: participant.totalQuestions,
        percentage: participant.percentage,
        durationSeconds: Math.max(1, participant.durationSeconds),
        completedAt: timestamp(participant.completedAt),
        answers: [...participant.answers]
          .sort((left, right) =>
            left.questionId.localeCompare(right.questionId),
          )
          .map((answer) => {
            const question = questionMap.get(answer.questionId);
            if (!question || question.correctIndex === undefined) {
              throw new Error(
                "A participant result references a quiz question without an answer key.",
              );
            }
            return {
              questionId: answer.questionId,
              selectedOptionIndex: answer.selectedOptionIndex,
              isCorrect: answer.selectedOptionIndex === question.correctIndex,
            };
          }),
      });
      participants.push(
        asRecord(participant.attemptId, 1, participantFingerprint, quiz.id),
      );
    }
  }

  for (const item of snapshot.creatorSpaceData.deletedQuizzes) {
    tombstones.push({
      id: item.quizId,
      revision: item.revision,
      slug: item.slug,
      fingerprint: await fingerprint({
        id: item.quizId,
        slug: item.slug,
        revision: item.revision,
        deletedAt: timestamp(item.deletedAt),
      }),
      deletedAt: item.deletedAt,
    });
  }

  const personalAttempts: VersionedSyncRecord[] = [];
  if (snapshot.preferences.syncPersonalHistory) {
    for (const attempt of snapshot.creatorSpaceData.personalAttempts) {
      if (
        attempt.answers.length !== attempt.totalQuestions ||
        attempt.score > attempt.totalQuestions ||
        Math.round((attempt.score / attempt.totalQuestions) * 100) !==
          attempt.percentage
      ) {
        throw new Error(
          "A personal-history record contains inconsistent score or answer data.",
        );
      }
      personalAttempts.push(
        asRecord(
          attempt.id,
          1,
          await fingerprint({
            id: attempt.id,
            quizId: attempt.quizId,
            quizTitle: attempt.quizTitle,
            playerName: attempt.playerName,
            score: attempt.score,
            totalQuestions: attempt.totalQuestions,
            percentage: attempt.percentage,
            durationSeconds: attempt.durationSeconds,
            answers: attempt.answers,
            completedAt: timestamp(attempt.completedAt),
          }),
        ),
      );
    }
  }

  return {
    sourceSpaceId: snapshot.sourceSpaceId,
    preferences: {
      ...asRecord(
        "preferences",
        snapshot.syncMetadata.preferencesRevision,
        await fingerprint(snapshot.preferences),
      ),
      syncPersonalHistory: snapshot.preferences.syncPersonalHistory,
    },
    quizzes,
    tombstones,
    participants,
    personalAttempts,
  };
}

function normalizeQuizForApply(
  quiz: CreatorSpaceBackupSnapshot["creatorSpaceData"]["quizzes"][number]["quiz"],
) {
  return {
    ...quiz,
    slug: quiz.slug ?? "",
    revision: quiz.revision ?? 1,
    locale: quiz.locale ?? "en",
    isPublic: Boolean(quiz.isPublic),
    isClosed: Boolean(quiz.isClosed),
    isLocked: Boolean(quiz.isLocked),
    updatedAt: quiz.updatedAt ?? quiz.createdAt,
  };
}

function localQuizVersion(
  quiz: CreatorSpaceBackupSnapshot["localData"]["quizzes"][number],
): number {
  if (quiz.recordVersion) return quiz.recordVersion;
  return Math.max(1, timestamp(quiz.updatedAt ?? quiz.createdAt));
}

async function mergeLocalData(
  drive: CreatorSpaceBackupSnapshot["localData"],
  production: CreatorSpaceBackupSnapshot["localData"],
): Promise<CreatorSpaceBackupSnapshot["localData"]> {
  const quizzes = new Map<
    string,
    CreatorSpaceBackupSnapshot["localData"]["quizzes"][number]
  >();
  for (const quiz of [...drive.quizzes, ...production.quizzes]) {
    const current = quizzes.get(quiz.id);
    if (!current) {
      quizzes.set(quiz.id, quiz);
      continue;
    }
    const currentVersion = localQuizVersion(current);
    const incomingVersion = localQuizVersion(quiz);
    if (incomingVersion > currentVersion) {
      quizzes.set(quiz.id, quiz);
      continue;
    }
    if (incomingVersion < currentVersion) continue;
    const currentContent = { ...current };
    const incomingContent = { ...quiz };
    delete currentContent.recordVersion;
    delete incomingContent.recordVersion;
    if (
      (await fingerprint(currentContent)) !==
      (await fingerprint(incomingContent))
    ) {
      throw new Error(
        `Private quiz "${quiz.title}" has different content at the same local revision. Sync stopped to protect both copies.`,
      );
    }
  }

  const attempts = new Map<
    string,
    CreatorSpaceBackupSnapshot["localData"]["attempts"][number]
  >();
  for (const attempt of [...drive.attempts, ...production.attempts]) {
    const current = attempts.get(attempt.id);
    if (!current) {
      attempts.set(attempt.id, attempt);
      continue;
    }
    if ((await fingerprint(current)) !== (await fingerprint(attempt))) {
      throw new Error(
        "A private local attempt ID has different content on the two devices. Sync stopped to protect both copies.",
      );
    }
  }

  const driveName = drive.playerName.trim();
  const productionName = production.playerName.trim();
  if (driveName && productionName && driveName !== productionName) {
    throw new Error(
      "The saved player name differs between this device and Google Drive. Resolve that local-only conflict before syncing.",
    );
  }

  return {
    quizzes: [...quizzes.values()],
    attempts: [...attempts.values()],
    playerName: productionName || driveName,
  };
}

async function withMergedLocalData(
  driveSnapshot: CreatorSpaceBackupSnapshot,
  productionSnapshot: CreatorSpaceBackupSnapshot,
): Promise<CreatorSpaceBackupSnapshot> {
  const localData = await mergeLocalData(
    driveSnapshot.localData,
    productionSnapshot.localData,
  );
  const candidate = {
    ...productionSnapshot,
    localData,
  };
  const snapshotFingerprint = await snapshotContentFingerprint(candidate);
  return validateCreatorSpaceBackupSnapshot({
    ...candidate,
    syncMetadata: {
      ...candidate.syncMetadata,
      snapshotFingerprint,
    },
  });
}

function validateDriveQuizUpdates(
  driveSnapshot: CreatorSpaceBackupSnapshot,
  productionSnapshot: CreatorSpaceBackupSnapshot,
  decisions: SyncDecision[],
): void {
  const questionOwners = new Map<string, string>();
  for (const item of productionSnapshot.creatorSpaceData.quizzes) {
    for (const question of item.quiz.questions) {
      questionOwners.set(question.id, item.quiz.id);
    }
  }

  for (const decision of decisions) {
    if (
      decision.kind !== "quiz" ||
      decision.direction !== "drive_to_production"
    ) {
      continue;
    }
    const incoming = driveSnapshot.creatorSpaceData.quizzes.find(
      (item) => item.quiz.id === decision.id,
    );
    const current = productionSnapshot.creatorSpaceData.quizzes.find(
      (item) => item.quiz.id === decision.id,
    );
    if (!incoming || !current) continue;
    if (incoming.quiz.slug !== current.quiz.slug) {
      throw new Error(
        `Quiz "${incoming.quiz.title}" has a conflicting share-link identity. Sync stopped before changing production.`,
      );
    }

    const normalizeQuestions = (questions: typeof incoming.quiz.questions) =>
      questions.map((question) => ({
        id: question.id,
        prompt: question.prompt,
        options: question.options,
        correctIndex: question.correctIndex,
        note: question.note ?? null,
      }));
    const sameQuestions =
      stableStringify(normalizeQuestions(incoming.quiz.questions)) ===
      stableStringify(normalizeQuestions(current.quiz.questions));
    if (
      !sameQuestions &&
      (Boolean(current.quiz.isLocked) || current.participants.length > 0)
    ) {
      throw new Error(
        `Quiz "${incoming.quiz.title}" has submissions or is locked, so its question content cannot be replaced during sync.`,
      );
    }

    for (const question of incoming.quiz.questions) {
      const owner = questionOwners.get(question.id);
      if (owner && owner !== incoming.quiz.id) {
        throw new Error(
          "A synchronized question ID belongs to another production quiz. Sync stopped before making changes.",
        );
      }
    }
  }
}

function groupParticipantsByQuiz(
  snapshot: CreatorSpaceBackupSnapshot,
  decisions: SyncDecision[],
): Map<string, unknown[]> {
  const needed = new Set(
    decisions
      .filter(
        (item) =>
          item.kind === "participant" &&
          item.direction === "drive_to_production",
      )
      .map((item) => item.id),
  );
  const grouped = new Map<string, unknown[]>();
  for (const item of snapshot.creatorSpaceData.quizzes) {
    const missing = item.participants.filter((participant) =>
      needed.has(participant.attemptId),
    );
    if (missing.length > 0) grouped.set(item.quiz.id, missing);
  }
  return grouped;
}

async function restoreMissingQuizzes(
  driveSnapshot: CreatorSpaceBackupSnapshot,
  productionState: SyncSideState,
  decisions: SyncDecision[],
  effectiveSyncPersonalHistory: boolean,
  options: CreatorSpaceSyncOptions,
): Promise<{
  restoredIds: Set<string>;
  mode: "same_space" | "clone" | null;
  personalAttemptsRestored: boolean;
}> {
  const existingQuizIds = new Set(
    productionState.quizzes.map((quiz) => quiz.id),
  );
  const missing = driveSnapshot.creatorSpaceData.quizzes.filter(
    (item) =>
      !existingQuizIds.has(item.quiz.id) &&
      decisions.some(
        (decision) =>
          decision.kind === "quiz" &&
          decision.id === item.quiz.id &&
          decision.direction === "drive_to_production",
      ),
  );
  const allowedPersonalIds = new Set(
    decisions
      .filter(
        (decision) =>
          decision.kind === "personal_attempt" &&
          (decision.direction === "drive_to_production" ||
            (missing.length > 0 && decision.direction === "none")),
      )
      .map((decision) => decision.id),
  );
  const personalAttemptsToRestore = effectiveSyncPersonalHistory
    ? driveSnapshot.creatorSpaceData.personalAttempts.filter((attempt) =>
        allowedPersonalIds.has(attempt.id),
      )
    : [];
  const cloneMode =
    driveSnapshot.sourceSpaceId !== productionState.sourceSpaceId;
  const needsPersonalOnlyClone =
    cloneMode && missing.length === 0 && personalAttemptsToRestore.length > 0;
  if (missing.length === 0 && !needsPersonalOnlyClone) {
    return {
      restoredIds: new Set(),
      mode: null,
      personalAttemptsRestored: false,
    };
  }

  if (!options.confirmRestore) {
    throw new Error(
      "Restoring missing Creator Space records requires an explicit confirmation step.",
    );
  }
  const filteredSnapshot = validateCreatorSpaceBackupSnapshot({
    ...driveSnapshot,
    preferences: {
      ...driveSnapshot.preferences,
      syncPersonalHistory: effectiveSyncPersonalHistory,
    },
    localData: { quizzes: [], attempts: [], playerName: "" },
    creatorSpaceData: {
      quizzes: missing,
      personalAttempts: personalAttemptsToRestore,
      deletedQuizzes: [],
    },
  });
  const result = await restoreCreatorSpaceBackupSnapshot(filteredSnapshot, {
    skipPreferences: true,
    confirmAfterPreflight: options.confirmRestore,
    onProgress: options.onProgress,
  });
  if (result.cancelled) {
    throw new Error(
      "Quiz restoration was cancelled. No sync upload was performed.",
    );
  }
  return {
    restoredIds: new Set(missing.map((item) => item.quiz.id)),
    mode: result.mode,
    personalAttemptsRestored: true,
  };
}

export async function synchronizeCreatorSpaceWithDrive(
  token: string,
  recoveryCode: string,
  options: CreatorSpaceSyncOptions = {},
): Promise<CreatorSpaceSyncResult> {
  const leaseId = crypto.randomUUID();
  let leaseAcquired = false;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let leaseRenewalError: unknown;
  try {
    await apiAcquireCreatorSpaceSyncLease(leaseId);
    leaseAcquired = true;
    heartbeat = setInterval(() => {
      void apiRenewCreatorSpaceSyncLease(leaseId).catch((error: unknown) => {
        leaseRenewalError = error;
      });
    }, 60_000);
    options.onProgress?.({ phase: "Reading Google Drive backup" });

    const downloaded = await downloadCreatorSpaceBackupFromDrive(token);
    const decrypted = await decryptCreatorSpaceBackup(
      downloaded.backup,
      recoveryCode,
    );
    const legacySchema = Boolean(
      decrypted &&
      typeof decrypted === "object" &&
      (decrypted as { schemaVersion?: unknown }).schemaVersion === 1,
    );
    const driveSnapshot = validateCreatorSpaceBackupSnapshot(decrypted);
    const driveFingerprintMatches =
      driveSnapshot.syncMetadata.snapshotFingerprint ===
      (await snapshotContentFingerprint(driveSnapshot));

    options.onProgress?.({ phase: "Reading production Creator Space" });
    const productionSnapshot = await createCreatorSpaceBackupSnapshot();
    // Ordinary sync is strictly scoped to the Space that created this backup.
    // Cross-Space recovery must use the separate, explicitly confirmed restore flow.
    assertSameCreatorSpace(
      driveSnapshot.sourceSpaceId,
      productionSnapshot.sourceSpaceId,
    );

    // Preflight and apply private/local data before any production changes.
    const preflightSnapshot = await withMergedLocalData(
      driveSnapshot,
      productionSnapshot,
    );
    applyCreatorSpaceBackupLocalData(preflightSnapshot);
    const [driveState, productionState] = await Promise.all([
      snapshotToSyncState(driveSnapshot),
      snapshotToSyncState(productionSnapshot),
    ]);
    const decisions = planCreatorSpaceSync(driveState, productionState);
    const conflicts = decisions.filter(
      (decision) => decision.direction === "conflict",
    );
    if (conflicts.length > 0) {
      return {
        status: "conflict",
        decisions,
        conflicts,
        uploaded: false,
        fileVersion: downloaded.fileVersion,
        modifiedTime: downloaded.modifiedTime,
        restoredQuizCount: 0,
      };
    }

    validateDriveQuizUpdates(driveSnapshot, productionSnapshot, decisions);
    if (leaseRenewalError) throw leaseRenewalError;

    const productionQuizById = new Map(
      productionSnapshot.creatorSpaceData.quizzes.map((item) => [
        item.quiz.id,
        item.quiz,
      ]),
    );
    const lockMismatch = driveSnapshot.creatorSpaceData.quizzes.some((item) => {
      const productionQuiz = productionQuizById.get(item.quiz.id);
      return (
        productionQuiz &&
        Boolean(productionQuiz.isLocked) !== Boolean(item.quiz.isLocked)
      );
    });
    const driveToProduction = decisions.filter(
      (decision) => decision.direction === "drive_to_production",
    );
    let restoredQuizCount = 0;
    if (driveToProduction.length > 0) {
      options.onProgress?.({ phase: "Applying newer Drive records" });
      await apiRenewCreatorSpaceSyncLease(leaseId);

      const preferencesDecision = driveToProduction.find(
        (decision) => decision.kind === "preferences",
      );
      const effectiveSyncPersonalHistory =
        preferencesDecision?.direction === "drive_to_production"
          ? driveSnapshot.preferences.syncPersonalHistory
          : productionSnapshot.preferences.syncPersonalHistory;
      const missingRestore = await restoreMissingQuizzes(
        driveSnapshot,
        productionState,
        decisions,
        effectiveSyncPersonalHistory,
        options,
      );
      restoredQuizCount = missingRestore.restoredIds.size;

      if (preferencesDecision) {
        await apiApplyCreatorSpaceSyncPreferences(
          {
            revision: driveSnapshot.syncMetadata.preferencesRevision,
            ...driveSnapshot.preferences,
          },
          leaseId,
        );
      }

      const postRestoreState =
        missingRestore.mode === "same_space" &&
        missingRestore.restoredIds.size > 0
          ? await apiGetCreatorSpaceSyncState({ pageSize: 1 })
          : null;
      for (const decision of driveToProduction) {
        if (decision.kind !== "quiz") continue;
        const item = driveSnapshot.creatorSpaceData.quizzes.find(
          (entry) => entry.quiz.id === decision.id,
        );
        if (!item) continue;
        if (missingRestore.restoredIds.has(decision.id)) {
          if (missingRestore.mode === "clone") continue;
          const currentRestoredQuiz = postRestoreState?.quizzes.find(
            (quiz) => quiz.id === decision.id,
          );
          if (!currentRestoredQuiz) {
            throw new Error(
              "A restored quiz is missing from the refreshed production state.",
            );
          }
          if (currentRestoredQuiz.revision > (item.quiz.revision ?? 1)) {
            continue;
          }
          const safeRestoredQuiz = {
            ...normalizeQuizForApply(item.quiz),
            revision: (item.quiz.revision ?? 1) + 1,
            isPublic: false,
            isClosed: true,
            updatedAt: new Date().toISOString(),
          };
          await apiApplyCreatorSpaceSyncQuiz(safeRestoredQuiz, leaseId);
          continue;
        }
        const result = await apiApplyCreatorSpaceSyncQuiz(
          normalizeQuizForApply(item.quiz),
          leaseId,
        );
        if (result.status === "missing") {
          throw new Error(
            "A quiz changed while synchronization was running. Refresh and retry.",
          );
        }
      }

      const tombstones = driveToProduction
        .filter((decision) => decision.kind === "tombstone")
        .map((decision) =>
          driveSnapshot.creatorSpaceData.deletedQuizzes.find(
            (item) => item.quizId === decision.id,
          ),
        )
        .filter((item): item is NonNullable<typeof item> => Boolean(item));
      for (let offset = 0; offset < tombstones.length; offset += 25) {
        await apiRestoreCreatorSpaceTombstones(
          tombstones.slice(offset, offset + 25),
          leaseId,
        );
      }

      const restoredIds = missingRestore.restoredIds;
      const groupedParticipants = groupParticipantsByQuiz(
        driveSnapshot,
        decisions,
      );
      for (const [quizId, participants] of groupedParticipants) {
        if (restoredIds.has(quizId)) continue;
        for (let offset = 0; offset < participants.length; offset += 25) {
          await apiApplyCreatorSpaceSyncParticipants(
            quizId,
            participants.slice(offset, offset + 25),
            leaseId,
          );
        }
      }

      if (!missingRestore.personalAttemptsRestored) {
        const personalIds = new Set(
          driveToProduction
            .filter((decision) => decision.kind === "personal_attempt")
            .map((decision) => decision.id),
        );
        const personalAttempts =
          driveSnapshot.creatorSpaceData.personalAttempts.filter((attempt) =>
            personalIds.has(attempt.id),
          );
        for (let offset = 0; offset < personalAttempts.length; offset += 25) {
          await apiApplyCreatorSpaceSyncPersonalAttempts(
            personalAttempts.slice(offset, offset + 25),
            leaseId,
          );
        }
      }
    }

    const driveLockedQuizIds = driveSnapshot.creatorSpaceData.quizzes
      .filter((item) => Boolean(item.quiz.isLocked))
      .map((item) => item.quiz.id);
    if (driveLockedQuizIds.length > 0) {
      const currentSyncState = await apiGetCreatorSpaceSyncState({
        pageSize: 1,
      });
      for (const quizId of driveLockedQuizIds) {
        const currentQuiz = currentSyncState.quizzes.find(
          (quiz) => quiz.id === quizId,
        );
        if (currentQuiz && !currentQuiz.isLocked) {
          await apiLockCreatorSpaceSyncQuiz(
            quizId,
            currentQuiz.revision,
            leaseId,
          );
        }
      }
    }

    options.onProgress?.({ phase: "Preparing merged encrypted backup" });
    await apiRenewCreatorSpaceSyncLease(leaseId);
    const refreshedProductionSnapshot =
      await createCreatorSpaceBackupSnapshot();
    const mergedSnapshot = await withMergedLocalData(
      driveSnapshot,
      refreshedProductionSnapshot,
    );
    applyCreatorSpaceBackupLocalData(mergedSnapshot);

    const coreChanged =
      legacySchema ||
      !driveFingerprintMatches ||
      driveSnapshot.sourceSpaceId !== mergedSnapshot.sourceSpaceId ||
      driveSnapshot.syncMetadata.preferencesRevision !==
        mergedSnapshot.syncMetadata.preferencesRevision ||
      decisions.some((decision) => decision.direction !== "none") ||
      lockMismatch ||
      stableStringify(driveSnapshot.localData) !==
        stableStringify(mergedSnapshot.localData);
    let fileVersion = downloaded.fileVersion;
    let modifiedTime = downloaded.modifiedTime;
    let uploaded = false;

    if (coreChanged) {
      options.onProgress?.({
        phase: "Encrypting and verifying Google Drive backup",
      });
      const encrypted = await encryptCreatorSpaceBackup(
        mergedSnapshot,
        recoveryCode,
      );
      const saved = await uploadCreatorSpaceBackupToDrive(token, encrypted, {
        expectedVersion: downloaded.fileVersion,
        snapshotFingerprint: mergedSnapshot.syncMetadata.snapshotFingerprint,
      });
      fileVersion = saved.fileVersion;
      modifiedTime = saved.modifiedTime;
      uploaded = true;
    }

    const tombstoneAcks = mergedSnapshot.creatorSpaceData.deletedQuizzes.map(
      (item) => ({ quizId: item.quizId, revision: item.revision }),
    );
    for (let offset = 0; offset < tombstoneAcks.length; offset += 100) {
      await apiAcknowledgeDriveTombstones(
        tombstoneAcks.slice(offset, offset + 100),
        leaseId,
      );
    }

    return {
      status: coreChanged ? "synchronized" : "already_synchronized",
      decisions,
      conflicts: [],
      uploaded,
      fileVersion,
      modifiedTime,
      restoredQuizCount,
    };
  } finally {
    if (heartbeat !== undefined) clearInterval(heartbeat);
    if (leaseAcquired) {
      await apiReleaseCreatorSpaceSyncLease(leaseId).catch(() => undefined);
    }
  }
}
