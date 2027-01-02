import { useMemo, useState } from "react";
import { ArrowRight, BarChart3, Link2, Lock, LogOut, Plus } from "lucide-react";
import type { Quiz, QuizAttempt } from "../types";
import { EN_COPY } from "../i18n/en";
import { extractQuizSlug } from "../utils/share";
import { TurnstileWidget, isTurnstileConfigured } from "./TurnstileWidget";

interface LibraryViewProps {
  myQuizzes: Quiz[];
  isLoading: boolean;
  loadError: string | null;
  attempts: QuizAttempt[];
  onCreate: () => void;
  onManage: (quiz: Quiz) => void;
  onPlay: (quiz: Quiz) => void;
  onUnlockAndManage: (
    slug: string,
    recoveryCode: string,
    turnstileToken?: string,
  ) => Promise<void>;
  onRestoreDeleted: (
    slug: string,
    recoveryCode: string,
    turnstileToken?: string,
  ) => Promise<void>;
  onSignOutAll: () => void;
  onCopyLink: (quiz: Quiz) => void;
  onOpenSpace?: () => void;
  creatorSpaceActive?: boolean;
  creatorSpaceUnavailableReason?: string;
}

export function LibraryView({
  myQuizzes,
  isLoading,
  loadError,
  attempts,
  onCreate,
  onManage,
  onPlay,
  onUnlockAndManage,
  onRestoreDeleted,
  onSignOutAll,
  onCopyLink,
  onOpenSpace,
  creatorSpaceActive = false,
  creatorSpaceUnavailableReason,
}: LibraryViewProps) {
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockCode, setUnlockCode] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<"unlock" | "restore">(
    "unlock",
  );
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const turnstileEnabled = isTurnstileConfigured();

  const recentAttempts = useMemo(
    () =>
      [...attempts]
        .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
        .slice(0, 6),
    [attempts],
  );

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (turnstileEnabled && recoveryMode !== "unlock") {
      setRecoveryMode("unlock");
      setUnlockError(
        "Complete the verification check for unlocking, then click Unlock Dashboard again.",
      );
      return;
    }
    const cleanSlug = extractQuizSlug(unlockInput);
    const cleanCode = unlockCode.trim();
    if (!cleanSlug || !cleanCode) {
      setUnlockError(
        "Enter a valid quiz link (or code) and your recovery code.",
      );
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setUnlockError("Complete the verification check before continuing.");
      return;
    }
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      await onUnlockAndManage(
        cleanSlug,
        cleanCode,
        turnstileToken || undefined,
      );
      setUnlockCode("");
      setUnlockInput("");
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : "Could not unlock quiz.",
      );
      if (turnstileEnabled) setTurnstileResetKey((prev) => prev + 1);
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRestoreSubmit = async () => {
    if (turnstileEnabled && recoveryMode !== "restore") {
      setRecoveryMode("restore");
      setUnlockError(
        "Complete the verification check for restoring, then click Restore Deleted Quiz again.",
      );
      return;
    }
    const cleanSlug = extractQuizSlug(unlockInput);
    const cleanCode = unlockCode.trim();
    if (!cleanSlug || !cleanCode) {
      setUnlockError(
        "Enter a valid quiz link (or code) and your recovery code.",
      );
      return;
    }
    if (turnstileEnabled && !turnstileToken) {
      setUnlockError("Complete the verification check before continuing.");
      return;
    }
    setIsUnlocking(true);
    setUnlockError(null);
    try {
      await onRestoreDeleted(cleanSlug, cleanCode, turnstileToken || undefined);
      setUnlockCode("");
      setUnlockInput("");
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : "Could not restore deleted quiz.",
      );
      if (turnstileEnabled) setTurnstileResetKey((prev) => prev + 1);
    } finally {
      setIsUnlocking(false);
    }
  };

  return (
    <div className="space-y-10 pb-16 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            {EN_COPY.library.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {EN_COPY.library.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {myQuizzes.length > 0 && (
            <button
              type="button"
              onClick={onSignOutAll}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:border-[var(--color-hover-border)] hover:text-[var(--color-ink)] whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              {EN_COPY.library.signOutAll}
            </button>
          )}
          <button
            type="button"
            onClick={onCreate}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-cobalt)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Quiz
          </button>
        </div>
      </div>

      {creatorSpaceUnavailableReason ? (
        <section
          role="status"
          className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] px-5 py-4"
        >
          <p className="text-sm font-semibold text-[var(--color-ink)]">
            Creator Space is temporarily paused
          </p>
          <p className="mt-1 text-xs leading-5 text-[var(--color-muted)]">
            {creatorSpaceUnavailableReason}
          </p>
        </section>
      ) : (
        onOpenSpace && (
          <section className="flex flex-col gap-3 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[var(--color-ink)]">
                {creatorSpaceActive
                  ? "Creator Space active on this device"
                  : "Use your quizzes across phone and desktop"}
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">
                {creatorSpaceActive
                  ? "Manage linked devices, rotate your Space recovery key, or claim older quizzes."
                  : "Create an accountless Creator Space or link this browser with a QR or manual code — no email required."}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSpace}
              className="shrink-0 cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap"
            >
              {creatorSpaceActive ? "Manage Space" : "Open Creator Space"}
            </button>
          </section>
        )
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-3 text-sm font-medium text-[var(--color-crimson-ink)]"
        >
          {loadError}
        </div>
      )}

      {isLoading ? (
        <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center text-sm text-[var(--color-muted)]">
          Loading your quizzes...
        </section>
      ) : myQuizzes.length === 0 ? (
        <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
          <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
            {EN_COPY.library.emptyTitle}
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--color-muted)]">
            {EN_COPY.library.emptyBody}
          </p>
          <button
            type="button"
            onClick={onCreate}
            className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
          >
            Create Your First Quiz
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      ) : (
        <section className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
          {myQuizzes.map((quiz) => {
            const qCount = quiz.questionCount ?? quiz.questions.length;
            const plays = quiz.submissionCount ?? 0;
            return (
              <div
                key={quiz.id}
                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-muted)]">
                    <span>{quiz.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {quiz.isPublic ? "Public on Discover" : "Private link"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {qCount} {qCount === 1 ? "question" : "questions"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {plays > 0
                        ? `${plays} ${plays === 1 ? "submission" : "submissions"}`
                        : "No submissions yet"}
                    </span>
                    {quiz.averagePercentage !== null &&
                      quiz.averagePercentage !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[var(--color-cobalt)] tabular-nums">
                            {quiz.averagePercentage}% avg
                          </span>
                        </>
                      )}
                    {quiz.isClosed && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[var(--color-crimson-ink)]">
                          Closed
                        </span>
                      </>
                    )}
                    {quiz.isLocked && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-medium text-[var(--color-ink)]">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Locked
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="font-display mt-1.5 truncate text-xl font-bold text-[var(--color-ink)]">
                    {quiz.title}
                  </h2>
                  <p className="mt-0.5 line-clamp-1 text-sm text-[var(--color-muted)]">
                    {quiz.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onManage(quiz)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-cobalt)] px-3.5 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap"
                  >
                    <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                    Manage
                  </button>
                  <button
                    type="button"
                    onClick={() => onCopyLink(quiz)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-medium text-[var(--color-ink)] transition-colors hover:bg-[var(--color-paper)] whitespace-nowrap"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Share Link
                  </button>
                  <button
                    type="button"
                    onClick={() => onPlay(quiz)}
                    className="cursor-pointer rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)] whitespace-nowrap"
                  >
                    Preview
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6">
        <h2 className="font-display text-lg font-bold text-[var(--color-ink)]">
          Unlock a quiz with your recovery code
        </h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Switching devices or cleared cookies? Enter your quiz link and
          recovery code to unlock it. To restore a deleted quiz, use the
          separate restore action within 30 days.
        </p>

        <form
          onSubmit={(e) => void handleUnlockSubmit(e)}
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <input
            type="text"
            aria-label="Quiz link or code"
            value={unlockInput}
            onChange={(e) => setUnlockInput(e.target.value)}
            placeholder="Quiz link or code"
            className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
          />
          <input
            type="password"
            aria-label="Recovery code"
            value={unlockCode}
            onChange={(e) => setUnlockCode(e.target.value)}
            placeholder="FC-XXXX-XXXX-XXXX"
            autoComplete="off"
            className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 font-mono text-sm text-[var(--color-ink)] placeholder:font-sans placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={
              isUnlocking ||
              (turnstileEnabled && recoveryMode === "unlock" && !turnstileToken)
            }
            className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-ink)] px-4 py-2.5 text-sm font-semibold text-[var(--color-paper)] transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {isUnlocking ? "Checking..." : "Unlock Dashboard"}
          </button>
          <button
            type="button"
            disabled={
              isUnlocking ||
              (turnstileEnabled &&
                recoveryMode === "restore" &&
                !turnstileToken)
            }
            onClick={() => void handleRestoreSubmit()}
            className="cursor-pointer rounded-lg border border-[var(--color-hairline)] px-4 py-2.5 text-sm font-semibold text-[var(--color-ink)] transition-colors hover:bg-[var(--color-paper)] disabled:opacity-60"
          >
            {isUnlocking ? "Restoring..." : "Restore Deleted Quiz"}
          </button>
        </form>

        {turnstileEnabled && (
          <div className="mt-4 space-y-2.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-3.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-[var(--color-muted)]">
                Verification action:
              </span>
              <button
                type="button"
                onClick={() => {
                  setRecoveryMode("unlock");
                  setUnlockError(null);
                }}
                className={`cursor-pointer rounded-md border px-2.5 py-1 font-semibold ${
                  recoveryMode === "unlock"
                    ? "border-[var(--color-cobalt)] bg-[var(--color-cobalt-soft)] text-[var(--color-cobalt)]"
                    : "border-[var(--color-hairline)] text-[var(--color-muted)]"
                }`}
              >
                Unlock
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecoveryMode("restore");
                  setUnlockError(null);
                }}
                className={`cursor-pointer rounded-md border px-2.5 py-1 font-semibold ${
                  recoveryMode === "restore"
                    ? "border-[var(--color-cobalt)] bg-[var(--color-cobalt-soft)] text-[var(--color-cobalt)]"
                    : "border-[var(--color-hairline)] text-[var(--color-muted)]"
                }`}
              >
                Restore
              </button>
            </div>
            <TurnstileWidget
              action={
                recoveryMode === "restore" ? "restore_quiz" : "recovery_unlock"
              }
              resetKey={turnstileResetKey}
              onToken={setTurnstileToken}
            />
          </div>
        )}

        {unlockError && (
          <p
            role="alert"
            className="mt-2.5 text-xs font-medium text-[var(--color-crimson-ink)]"
          >
            {unlockError}
          </p>
        )}
      </section>

      {recentAttempts.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
            Recent Plays on This Browser
          </h2>
          <div className="divide-y divide-[var(--color-hairline)] rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            {recentAttempts.map((attempt) => (
              <div
                key={attempt.id}
                className="flex items-center justify-between gap-4 px-5 py-3.5 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--color-ink)]">
                    {attempt.quizTitle}
                  </p>
                  <p className="text-xs text-[var(--color-muted)]">
                    {attempt.playerName}
                  </p>
                </div>
                <p className="shrink-0 font-semibold text-[var(--color-ink)] tabular-nums">
                  {attempt.score}/{attempt.totalQuestions} ·{" "}
                  {attempt.percentage}%
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
