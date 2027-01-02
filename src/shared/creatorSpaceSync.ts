export type SyncDirection =
  "drive_to_production" | "production_to_drive" | "none" | "conflict";

export type SyncRecordKind =
  "preferences" | "quiz" | "tombstone" | "participant" | "personal_attempt";

export interface VersionedSyncRecord {
  id: string;
  revision: number;
  fingerprint: string;
  quizId?: string;
  slug?: string;
}

export interface TombstoneSyncRecord extends VersionedSyncRecord {
  deletedAt: string;
}

export interface SyncSideState {
  sourceSpaceId: string;
  preferences: (VersionedSyncRecord & { syncPersonalHistory?: boolean }) | null;
  quizzes: VersionedSyncRecord[];
  tombstones: TombstoneSyncRecord[];
  participants: VersionedSyncRecord[];
  personalAttempts: VersionedSyncRecord[];
}

/**
 * A Drive snapshot is bound to the Creator Space that produced it.
 * Cross-Space recovery must use the explicit restore flow, never ordinary sync.
 */
export function assertSameCreatorSpace(
  driveSourceSpaceId: string,
  productionSpaceId: string,
): void {
  if (
    !driveSourceSpaceId ||
    !productionSpaceId ||
    driveSourceSpaceId !== productionSpaceId
  ) {
    throw new Error(
      "This Google Drive backup belongs to a different Creator Space. Sync is only for the same Space. Use Restore backup to recover it into the intended Creator Space.",
    );
  }
}

export interface SyncDecision {
  kind: SyncRecordKind;
  id: string;
  direction: SyncDirection;
  reason:
    | "missing_on_drive"
    | "missing_in_production"
    | "drive_is_newer"
    | "production_is_newer"
    | "identical"
    | "same_revision_different_content"
    | "append_only_content_mismatch"
    | "deletion_is_newer"
    | "active_record_is_newer";
}

function validateRecord(record: VersionedSyncRecord): void {
  if (
    !record.id ||
    !Number.isSafeInteger(record.revision) ||
    record.revision < 1 ||
    !/^[a-f0-9]{64}$/i.test(record.fingerprint)
  ) {
    throw new Error("A synchronization record has invalid version metadata.");
  }
}

function compareMutable(
  kind: "preferences" | "quiz" | "tombstone",
  id: string,
  drive: VersionedSyncRecord | null,
  production: VersionedSyncRecord | null,
): SyncDecision {
  if (drive) validateRecord(drive);
  if (production) validateRecord(production);
  if (!drive && !production) {
    return { kind, id, direction: "none", reason: "identical" };
  }
  if (drive && !production) {
    return {
      kind,
      id,
      direction: "drive_to_production",
      reason: "missing_in_production",
    };
  }
  if (!drive && production) {
    return {
      kind,
      id,
      direction: "production_to_drive",
      reason: "missing_on_drive",
    };
  }
  if (drive!.revision > production!.revision) {
    return {
      kind,
      id,
      direction: "drive_to_production",
      reason: "drive_is_newer",
    };
  }
  if (production!.revision > drive!.revision) {
    return {
      kind,
      id,
      direction: "production_to_drive",
      reason: "production_is_newer",
    };
  }
  if (drive!.fingerprint === production!.fingerprint) {
    return { kind, id, direction: "none", reason: "identical" };
  }
  return {
    kind,
    id,
    direction: "conflict",
    reason: "same_revision_different_content",
  };
}

function compareAppendOnly(
  kind: "participant" | "personal_attempt",
  drive: VersionedSyncRecord | undefined,
  production: VersionedSyncRecord | undefined,
): SyncDecision {
  const id = drive?.id ?? production?.id ?? "";
  if (drive) validateRecord(drive);
  if (production) validateRecord(production);
  if (drive && !production) {
    return {
      kind,
      id,
      direction: "drive_to_production",
      reason: "missing_in_production",
    };
  }
  if (!drive && production) {
    return {
      kind,
      id,
      direction: "production_to_drive",
      reason: "missing_on_drive",
    };
  }
  if (!drive && !production) {
    return { kind, id, direction: "none", reason: "identical" };
  }
  if (drive!.fingerprint === production!.fingerprint) {
    return { kind, id, direction: "none", reason: "identical" };
  }
  return {
    kind,
    id,
    direction: "conflict",
    reason: "append_only_content_mismatch",
  };
}

function compareTombstoneToQuiz(
  tombstone: TombstoneSyncRecord,
  quiz: VersionedSyncRecord,
  tombstoneSide: "drive" | "production",
): SyncDecision {
  validateRecord(tombstone);
  validateRecord(quiz);
  if (tombstone.slug && quiz.slug && tombstone.slug !== quiz.slug) {
    return conflict(tombstone.id);
  }
  if (tombstone.revision > quiz.revision) {
    return {
      kind: "tombstone",
      id: tombstone.id,
      direction:
        tombstoneSide === "drive"
          ? "drive_to_production"
          : "production_to_drive",
      reason: "deletion_is_newer",
    };
  }
  if (quiz.revision > tombstone.revision) {
    return {
      kind: "quiz",
      id: quiz.id,
      direction:
        tombstoneSide === "drive"
          ? "production_to_drive"
          : "drive_to_production",
      reason: "active_record_is_newer",
    };
  }
  return {
    kind: "tombstone",
    id: tombstone.id,
    direction: "conflict",
    reason: "same_revision_different_content",
  };
}

function conflict(id: string): SyncDecision {
  return {
    kind: "tombstone",
    id,
    direction: "conflict",
    reason: "same_revision_different_content",
  };
}

/**
 * Reconcile each record independently. Quiz revisions are mutable versions;
 * participant submissions and personal-history entries are append-only.
 * A deletion wins only when its revision is strictly newer than the active quiz.
 */
export function planCreatorSpaceSync(
  drive: SyncSideState,
  production: SyncSideState,
): SyncDecision[] {
  const decisions: SyncDecision[] = [];

  const preferencesDecision = compareMutable(
    "preferences",
    drive.preferences?.id ?? production.preferences?.id ?? "preferences",
    drive.preferences,
    production.preferences,
  );
  decisions.push(preferencesDecision);

  const effectivePreferences =
    drive.preferences && production.preferences
      ? drive.preferences.revision > production.preferences.revision
        ? drive.preferences
        : production.preferences.revision > drive.preferences.revision
          ? production.preferences
          : drive.preferences.fingerprint === production.preferences.fingerprint
            ? drive.preferences
            : null
      : (drive.preferences ?? production.preferences);
  const personalHistoryEnabled =
    effectivePreferences?.syncPersonalHistory !== false &&
    preferencesDecision.direction !== "conflict";

  const driveQuizzes = new Map<string, VersionedSyncRecord>(
    drive.quizzes.map((record) => [record.id, record] as const),
  );
  const productionQuizzes = new Map<string, VersionedSyncRecord>(
    production.quizzes.map((record) => [record.id, record] as const),
  );
  const driveTombstones = new Map<string, TombstoneSyncRecord>(
    drive.tombstones.map((record) => [record.id, record] as const),
  );
  const productionTombstones = new Map<string, TombstoneSyncRecord>(
    production.tombstones.map((record) => [record.id, record] as const),
  );
  const deletedQuizIds = new Set<string>();
  const quizIds = new Set([
    ...driveQuizzes.keys(),
    ...productionQuizzes.keys(),
    ...driveTombstones.keys(),
    ...productionTombstones.keys(),
  ]);

  for (const id of quizIds) {
    const driveQuiz = driveQuizzes.get(id) ?? null;
    const productionQuiz = productionQuizzes.get(id) ?? null;
    const driveTombstone = driveTombstones.get(id);
    const productionTombstone = productionTombstones.get(id);

    if (
      (driveTombstone && driveQuiz) ||
      (productionTombstone && productionQuiz)
    ) {
      decisions.push(conflict(id));
      deletedQuizIds.add(id);
      continue;
    }
    if (driveTombstone && productionTombstone) {
      if (
        driveTombstone.slug &&
        productionTombstone.slug &&
        driveTombstone.slug !== productionTombstone.slug
      ) {
        decisions.push(conflict(id));
        deletedQuizIds.add(id);
        continue;
      }
      const decision = compareMutable(
        "tombstone",
        id,
        driveTombstone,
        productionTombstone,
      );
      decisions.push(decision);
      if (decision.reason !== "active_record_is_newer") deletedQuizIds.add(id);
      continue;
    }
    if (driveTombstone && productionQuiz) {
      const decision = compareTombstoneToQuiz(
        driveTombstone,
        productionQuiz,
        "drive",
      );
      decisions.push(decision);
      if (decision.reason === "deletion_is_newer") deletedQuizIds.add(id);
      continue;
    }
    if (productionTombstone && driveQuiz) {
      const decision = compareTombstoneToQuiz(
        productionTombstone,
        driveQuiz,
        "production",
      );
      decisions.push(decision);
      if (decision.reason === "deletion_is_newer") deletedQuizIds.add(id);
      continue;
    }
    if (driveTombstone) {
      decisions.push(compareMutable("tombstone", id, driveTombstone, null));
      deletedQuizIds.add(id);
      continue;
    }
    if (productionTombstone) {
      decisions.push(
        compareMutable("tombstone", id, null, productionTombstone),
      );
      deletedQuizIds.add(id);
      continue;
    }
    decisions.push(compareMutable("quiz", id, driveQuiz, productionQuiz));
  }

  const driveParticipants = new Map<string, VersionedSyncRecord>(
    drive.participants.map((record) => [record.id, record] as const),
  );
  const productionParticipants = new Map<string, VersionedSyncRecord>(
    production.participants.map((record) => [record.id, record] as const),
  );
  for (const id of new Set([
    ...driveParticipants.keys(),
    ...productionParticipants.keys(),
  ])) {
    const driveParticipant = driveParticipants.get(id);
    const productionParticipant = productionParticipants.get(id);
    const quizId = driveParticipant?.quizId ?? productionParticipant?.quizId;
    if (quizId && deletedQuizIds.has(quizId)) continue;
    decisions.push(
      compareAppendOnly("participant", driveParticipant, productionParticipant),
    );
  }

  if (personalHistoryEnabled) {
    const drivePersonal = new Map<string, VersionedSyncRecord>(
      drive.personalAttempts.map((record) => [record.id, record] as const),
    );
    const productionPersonal = new Map<string, VersionedSyncRecord>(
      production.personalAttempts.map((record) => [record.id, record] as const),
    );
    for (const id of new Set([
      ...drivePersonal.keys(),
      ...productionPersonal.keys(),
    ])) {
      decisions.push(
        compareAppendOnly(
          "personal_attempt",
          drivePersonal.get(id),
          productionPersonal.get(id),
        ),
      );
    }
  }

  return decisions;
}
