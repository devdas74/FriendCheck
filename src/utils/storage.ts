import type { Quiz, QuizAttempt } from "../types";

const QUIZZES_KEY = "friendcheck_quizzes_v1";
const ATTEMPTS_KEY = "friendcheck_attempts_v1";
const PLAYER_NAME_KEY = "friendcheck_player_name_v1";
const PERSONAL_ATTEMPT_OUTBOX_KEY = "friendcheck_personal_attempt_outbox_v1";
const SPACE_DISPLAY_NAME_SYNC_KEY = "friendcheck_space_display_name_sync_v1";
const PERSONAL_HISTORY_CURSOR_KEY = "friendcheck_personal_history_cursor_v1";
const ACTIVE_BACKUP_RESTORE_KEY = "friendcheck_active_backup_restore_v1";
const LAST_BACKUP_AT_KEY = "friendcheck_last_backup_at_v1";

export function loadLastBackupAt(): string | null {
  try {
    const value = localStorage.getItem(LAST_BACKUP_AT_KEY);
    return value && Number.isFinite(Date.parse(value)) ? value : null;
  } catch {
    return null;
  }
}

export function saveLastBackupAt(value: string): boolean {
  try {
    localStorage.setItem(LAST_BACKUP_AT_KEY, value);
    return true;
  } catch {
    return false;
  }
}

export interface ActiveBackupRestoreState {
  restoreId: string;
  fingerprint: string;
}

export function loadActiveBackupRestore(): ActiveBackupRestoreState | null {
  try {
    const raw = localStorage.getItem(ACTIVE_BACKUP_RESTORE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === "object" &&
      value !== null &&
      "restoreId" in value &&
      "fingerprint" in value &&
      typeof value.restoreId === "string" &&
      typeof value.fingerprint === "string"
    ) {
      return { restoreId: value.restoreId, fingerprint: value.fingerprint };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveActiveBackupRestore(
  state: ActiveBackupRestoreState,
): boolean {
  try {
    localStorage.setItem(ACTIVE_BACKUP_RESTORE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function clearActiveBackupRestore(): void {
  try {
    localStorage.removeItem(ACTIVE_BACKUP_RESTORE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export interface SpaceDisplayNameSyncState {
  spaceId: string;
  value: string | null;
}

export function loadCustomQuizzes(): Quiz[] {
  try {
    const raw = localStorage.getItem(QUIZZES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Quiz[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomQuizzes(quizzes: Quiz[]): boolean {
  try {
    localStorage.setItem(QUIZZES_KEY, JSON.stringify(quizzes));
    return true;
  } catch {
    // Report quota/storage failures to backup restore callers.
    return false;
  }
}

export function loadAttempts(): QuizAttempt[] {
  try {
    const raw = localStorage.getItem(ATTEMPTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QuizAttempt[]) : [];
  } catch {
    return [];
  }
}

export function saveAttempts(attempts: QuizAttempt[]): boolean {
  try {
    const merged = new Map<string, QuizAttempt>();
    for (const attempt of loadAttempts()) merged.set(attempt.id, attempt);
    for (const attempt of attempts) merged.set(attempt.id, attempt);
    const ordered = Array.from(merged.values()).sort(
      (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt),
    );
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(ordered));
    return true;
  } catch {
    // Preserve the server cursor until local history can be stored safely.
    return false;
  }
}

export function replaceAttempts(attempts: QuizAttempt[]): boolean {
  try {
    localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedPlayerName(): string {
  try {
    return localStorage.getItem(PLAYER_NAME_KEY) || "";
  } catch {
    return "";
  }
}

export function savePlayerName(name: string): boolean {
  try {
    localStorage.setItem(PLAYER_NAME_KEY, name.trim());
    return true;
  } catch {
    return false;
  }
}

export function loadPersonalAttemptOutbox(): QuizAttempt[] {
  try {
    const raw = localStorage.getItem(PERSONAL_ATTEMPT_OUTBOX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QuizAttempt[]) : [];
  } catch {
    return [];
  }
}

export function enqueuePersonalAttempts(attempts: QuizAttempt[]): void {
  try {
    const existing = loadPersonalAttemptOutbox();
    const byId = new Map<string, QuizAttempt>();
    for (const attempt of existing) byId.set(attempt.id, attempt);
    for (const attempt of attempts) byId.set(attempt.id, attempt);
    localStorage.setItem(
      PERSONAL_ATTEMPT_OUTBOX_KEY,
      JSON.stringify(Array.from(byId.values())),
    );
  } catch {
    // Keep the original local attempt history even if the outbox is full.
  }
}

export function removePersonalAttemptsFromOutbox(ids: string[]): void {
  try {
    const remove = new Set(ids);
    const remaining = loadPersonalAttemptOutbox().filter(
      (attempt) => !remove.has(attempt.id),
    );
    localStorage.setItem(
      PERSONAL_ATTEMPT_OUTBOX_KEY,
      JSON.stringify(remaining),
    );
  } catch {
    // A later retry will safely resend; the server deduplicates by attempt ID.
  }
}

export function loadSpaceDisplayNameSyncState(): SpaceDisplayNameSyncState | null {
  try {
    const raw = localStorage.getItem(SPACE_DISPLAY_NAME_SYNC_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SpaceDisplayNameSyncState>;
    if (
      typeof parsed.spaceId !== "string" ||
      !(typeof parsed.value === "string" || parsed.value === null)
    ) {
      return null;
    }
    return { spaceId: parsed.spaceId, value: parsed.value };
  } catch {
    return null;
  }
}

export function saveSpaceDisplayNameSyncState(
  state: SpaceDisplayNameSyncState,
): void {
  try {
    localStorage.setItem(SPACE_DISPLAY_NAME_SYNC_KEY, JSON.stringify(state));
  } catch {
    // The server remains authoritative; this marker is only local reconciliation state.
  }
}

export function loadPersonalHistorySyncCursor(spaceId: string): number {
  try {
    const raw = localStorage.getItem(PERSONAL_HISTORY_CURSOR_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { spaceId?: unknown; sequence?: unknown };
    if (
      parsed.spaceId !== spaceId ||
      typeof parsed.sequence !== "number" ||
      !Number.isSafeInteger(parsed.sequence) ||
      parsed.sequence < 0
    ) {
      return 0;
    }
    return parsed.sequence;
  } catch {
    return 0;
  }
}

export function savePersonalHistorySyncCursor(
  spaceId: string,
  sequence: number,
): void {
  try {
    localStorage.setItem(
      PERSONAL_HISTORY_CURSOR_KEY,
      JSON.stringify({ spaceId, sequence }),
    );
  } catch {
    // If local storage is unavailable, the next sync safely starts from the beginning.
  }
}
