export interface CreatorSpaceSyncCursor {
  participantAfterId?: string;
  personalAfterSequence?: number;
  pageSize?: number;
}

export interface CreatorSpaceSyncRecord {
  id: string;
  revision: number;
  fingerprint: string;
}

export interface CreatorSpaceSyncState {
  space: {
    id: string;
    revision: number;
    preferences: {
      defaultCreatorName: string | null;
      locale: "en" | "hi";
      defaultIsPublic: boolean;
      syncPersonalHistory: boolean;
    };
  };
  quizzes: Array<{
    id: string;
    slug: string;
    revision: number;
    isLocked: boolean;
    updatedAt: string;
    fingerprint: string;
  }>;
  tombstones: Array<{
    quizId: string;
    slug: string;
    revision: number;
    deletedAt: string;
    driveSyncedAt: string | null;
  }>;
  participants: Array<{
    id: string;
    quizId: string;
    completedAt: string;
    fingerprint: string;
  }>;
  personalAttempts: Array<{
    sequence: number;
    id: string;
    quizId: string;
    completedAt: string;
    fingerprint: string;
  }>;
  nextParticipantAfterId: string | null;
  nextPersonalAfterSequence: number | null;
  hasMoreParticipants: boolean;
  hasMorePersonalAttempts: boolean;
}

async function syncRequest<T>(payload: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/creator-space/sync-state", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & Record<string, unknown>;
  if (!response.ok) {
    throw new Error(
      data.error ||
        `Creator Space synchronization failed (${response.status}).`,
    );
  }
  return data as T;
}

export function apiGetCreatorSpaceSyncState(
  cursor: CreatorSpaceSyncCursor = {},
): Promise<CreatorSpaceSyncState> {
  return syncRequest<CreatorSpaceSyncState>({
    operation: "state",
    cursor,
  });
}

export function apiAcknowledgeDriveTombstones(
  tombstones: Array<{ quizId: string; revision: number }>,
  leaseId: string,
): Promise<{ acknowledged: number }> {
  return syncRequest<{ acknowledged: number }>({
    operation: "acknowledge-drive-tombstones",
    tombstones,
    leaseId,
  });
}

export async function apiRestoreCreatorSpaceTombstones(
  tombstones: Array<{
    quizId: string;
    slug: string;
    revision: number;
    deletedAt: string;
  }>,
  leaseId?: string,
): Promise<{ restored: number; alreadyPresent: number; ignoredNewer: number }> {
  const response = await fetch("/api/creator-space/restore", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      operation: "restore-tombstones",
      tombstones,
      ...(leaseId ? { syncLeaseId: leaseId } : {}),
    }),
  });
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & Record<string, unknown>;
  if (!response.ok) {
    throw new Error(
      data.error || `Could not restore deletion markers (${response.status}).`,
    );
  }
  return data as {
    restored: number;
    alreadyPresent: number;
    ignoredNewer: number;
  };
}

export function apiAcquireCreatorSpaceSyncLease(
  leaseId: string,
): Promise<{ leaseId: string; expiresAt: string }> {
  return syncRequest<{ leaseId: string; expiresAt: string }>({
    operation: "acquire-lease",
    leaseId,
  });
}

export function apiRenewCreatorSpaceSyncLease(
  leaseId: string,
): Promise<{ leaseId: string; expiresAt: string }> {
  return syncRequest<{ leaseId: string; expiresAt: string }>({
    operation: "renew-lease",
    leaseId,
  });
}

export function apiReleaseCreatorSpaceSyncLease(
  leaseId: string,
): Promise<{ released: boolean }> {
  return syncRequest<{ released: boolean }>({
    operation: "release-lease",
    leaseId,
  });
}

export function apiLockCreatorSpaceSyncQuiz(
  quizId: string,
  expectedRevision: number,
  leaseId: string,
): Promise<{ status: "locked" | "already_locked" }> {
  return syncRequest({
    operation: "lock-quiz",
    quizId,
    expectedRevision,
    leaseId,
  });
}

export function apiApplyCreatorSpaceSyncQuiz(
  quiz: unknown,
  leaseId: string,
): Promise<{
  status: "updated" | "already_present" | "production_newer" | "missing";
}> {
  return syncRequest({
    operation: "apply-quiz",
    quiz,
    leaseId,
  });
}

export function apiApplyCreatorSpaceSyncParticipants(
  quizId: string,
  participants: unknown[],
  leaseId: string,
): Promise<{ inserted: number; alreadyPresent: number }> {
  return syncRequest({
    operation: "apply-participants",
    quizId,
    participants,
    leaseId,
  });
}

export function apiApplyCreatorSpaceSyncPersonalAttempts(
  attempts: unknown[],
  leaseId: string,
): Promise<{ inserted: number; alreadyPresent: number }> {
  return syncRequest({
    operation: "apply-personal-attempts",
    attempts,
    leaseId,
  });
}

export function apiApplyCreatorSpaceSyncPreferences(
  preferences: unknown,
  leaseId: string,
): Promise<{ status: "updated" | "already_present" | "production_newer" }> {
  return syncRequest({
    operation: "apply-preferences",
    preferences,
    leaseId,
  });
}
