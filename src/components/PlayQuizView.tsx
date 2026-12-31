import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Link2,
  Lock,
  MessageCircle,
  RotateCcw,
  Share2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { Quiz, QuizAttempt, ServerAttemptResult } from "../types";
import {
  ApiError,
  apiGetMyResult,
  apiStartPlaySession,
  apiSubmitAttempt,
} from "../utils/api";
import {
  buildChallengeMessage,
  buildShareUrl,
  buildWhatsAppShareUrl,
  formatDuration,
} from "../utils/share";
import { playTone } from "../utils/sound";
import { EN_COPY } from "../i18n/en";
import { TurnstileWidget, isTurnstileConfigured } from "./TurnstileWidget";

interface PlayQuizViewProps {
  quiz: Quiz;
  defaultPlayerName: string;
  existingAttempts: QuizAttempt[];
  onSaveAttempt: (attempt: QuizAttempt) => void;
  onExit: () => void;
  onViewLeaderboard: (quiz: Quiz) => void;
  onCopyLink: (quiz: Quiz) => void;
  onCreateQuiz: () => void;
}

type Stage = "intro" | "active" | "results";

export function PlayQuizView({
  quiz,
  defaultPlayerName,
  existingAttempts,
  onSaveAttempt,
  onExit,
  onViewLeaderboard,
  onCopyLink,
  onCreateQuiz,
}: PlayQuizViewProps) {
  const isBackendQuiz = quiz.source === "backend" && Boolean(quiz.slug);
  const [stage, setStage] = useState<Stage>("intro");
  const [playerName, setPlayerName] = useState(defaultPlayerName);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState<number[]>([]);
  const [muted, setMuted] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loadingOwnResult, setLoadingOwnResult] = useState(false);
  const [copiedChallenge, setCopiedChallenge] = useState(false);
  const [lastAttempt, setLastAttempt] = useState<QuizAttempt | null>(null);
  const [serverResult, setServerResult] = useState<ServerAttemptResult | null>(
    null,
  );
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const turnstileEnabled = isTurnstileConfigured();
  const starterStartedAtRef = useRef<number>(Date.now());

  // Automatically restore participant's own result when revisiting a completed backend quiz
  useEffect(() => {
    if (!isBackendQuiz || !quiz.slug || !quiz.alreadySubmitted) return;
    let cancelled = false;
    setLoadingOwnResult(true);
    apiGetMyResult(quiz.slug)
      .then((res) => {
        if (!cancelled) {
          setServerResult(res);
          setStage("results");
        }
      })
      .catch(() => {
        // Stay on intro with alreadySubmitted message if cookie result isn't retrievable
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingOwnResult(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isBackendQuiz, quiz.slug, quiz.alreadySubmitted]);

  const currentQuestion = quiz.questions[currentIndex];
  const chosenOption = selectedAnswers[currentIndex];
  const hasAnsweredCurrent = chosenOption !== undefined;
  const isLastQuestion = currentIndex === quiz.questions.length - 1;

  const progressPercent = useMemo(() => {
    if (stage === "results") return 100;
    if (quiz.questions.length === 0) return 0;
    const completed = hasAnsweredCurrent ? currentIndex + 1 : currentIndex;
    return Math.round((completed / quiz.questions.length) * 100);
  }, [stage, currentIndex, hasAnsweredCurrent, quiz.questions.length]);

  const quizLeaderboard = useMemo(() => {
    return existingAttempts
      .filter((a) => a.quizId === quiz.id)
      .sort(
        (a, b) => b.score - a.score || a.durationSeconds - b.durationSeconds,
      )
      .slice(0, 5);
  }, [existingAttempts, quiz.id]);

  const handleStart = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setStartError(null);
    setSubmitError(null);
    setSelectedAnswers([]);
    setCurrentIndex(0);
    setLastAttempt(null);
    setServerResult(null);

    if (isBackendQuiz && quiz.slug) {
      setIsStarting(true);
      try {
        const session = await apiStartPlaySession(quiz.slug);
        if (session.alreadySubmitted) {
          const own = await apiGetMyResult(quiz.slug).catch(() => null);
          if (own) {
            setServerResult(own);
            setStage("results");
            return;
          }
          setStartError(EN_COPY.play.alreadySubmittedBody);
          return;
        }
        setStage("active");
      } catch (err) {
        setStartError(
          err instanceof ApiError
            ? err.message
            : "Could not start this quiz right now.",
        );
      } finally {
        setIsStarting(false);
      }
      return;
    }

    starterStartedAtRef.current = Date.now();
    setStage("active");
  };

  const handleSelectOption = useCallback(
    (optionIndex: number) => {
      if (stage !== "active" || !currentQuestion) return;
      if (!isBackendQuiz && hasAnsweredCurrent) return;

      if (!isBackendQuiz && currentQuestion.correctIndex !== undefined) {
        const isCorrect = optionIndex === currentQuestion.correctIndex;
        playTone(isCorrect ? "correct" : "wrong", muted);
      }

      setSelectedAnswers((prev) => {
        const next = [...prev];
        next[currentIndex] = optionIndex;
        return next;
      });
    },
    [
      stage,
      hasAnsweredCurrent,
      currentQuestion,
      muted,
      currentIndex,
      isBackendQuiz,
    ],
  );

  const handleNext = useCallback(async () => {
    if (!hasAnsweredCurrent || isSubmitting) return;

    if (!isLastQuestion) {
      setCurrentIndex((prev) => prev + 1);
      return;
    }

    if (isBackendQuiz && quiz.slug) {
      if (turnstileEnabled && !turnstileToken) {
        setSubmitError("Complete the verification check before submitting.");
        return;
      }
      setIsSubmitting(true);
      setSubmitError(null);
      try {
        // Duration is calculated strictly on the server from play_sessions.started_at
        const result = await apiSubmitAttempt(quiz.slug, {
          ...(playerName.trim() ? { playerName: playerName.trim() } : {}),
          answers: quiz.questions.map((q, idx) => ({
            questionId: q.id,
            selectedOptionIndex: selectedAnswers[idx],
          })),
          ...(turnstileToken ? { turnstileToken } : {}),
        });
        setServerResult(result);
        onSaveAttempt({
          id: result.attemptId,
          quizId: quiz.id,
          quizTitle: quiz.title,
          playerName: result.playerName,
          score: result.score,
          totalQuestions: result.totalQuestions,
          percentage: result.percentage,
          durationSeconds: result.durationSeconds,
          answers: result.breakdown.map((b) => b.selectedOptionIndex),
          completedAt: result.completedAt,
        });
        playTone("finish", muted);
        setStage("results");
      } catch (error) {
        const message =
          error instanceof ApiError
            ? error.message
            : "Could not submit your answers. Please try again.";
        setSubmitError(message);
        if (turnstileEnabled) {
          setTurnstileResetKey((prev) => prev + 1);
        }
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Starter editorial quiz (no private user answer key)
    const durationSeconds = Math.max(
      1,
      Math.round((Date.now() - starterStartedAtRef.current) / 1000),
    );
    const displayName =
      playerName.trim() || `Guest ${Math.floor(100 + Math.random() * 900)}`;
    const score = quiz.questions.reduce(
      (sum, q, idx) => sum + (selectedAnswers[idx] === q.correctIndex ? 1 : 0),
      0,
    );
    const attempt: QuizAttempt = {
      id: `attempt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      quizId: quiz.id,
      quizTitle: quiz.title,
      playerName: displayName,
      score,
      totalQuestions: quiz.questions.length,
      percentage: Math.round((score / quiz.questions.length) * 100),
      durationSeconds,
      answers: selectedAnswers,
      completedAt: new Date().toISOString(),
    };
    setLastAttempt(attempt);
    onSaveAttempt(attempt);
    playTone("finish", muted);
    setStage("results");
  }, [
    hasAnsweredCurrent,
    isSubmitting,
    isLastQuestion,
    isBackendQuiz,
    quiz,
    selectedAnswers,
    playerName,
    onSaveAttempt,
    muted,
    turnstileEnabled,
    turnstileToken,
  ]);

  useEffect(() => {
    if (stage !== "active") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (["1", "2", "3", "4"].includes(event.key)) {
        const idx = Number(event.key) - 1;
        if (currentQuestion && idx < currentQuestion.options.length) {
          event.preventDefault();
          handleSelectOption(idx);
        }
      } else if (hasAnsweredCurrent && event.key === "Enter") {
        event.preventDefault();
        void handleNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    stage,
    hasAnsweredCurrent,
    currentQuestion,
    handleSelectOption,
    handleNext,
  ]);

  const handleRestart = () => {
    setSelectedAnswers([]);
    setCurrentIndex(0);
    setLastAttempt(null);
    setServerResult(null);
    starterStartedAtRef.current = Date.now();
    setStage("active");
  };

  const verdictLabel = (percentage: number) => {
    if (percentage === 100) return "Perfect read. You know every detail.";
    if (percentage >= 80) return "Close friend territory.";
    if (percentage >= 60) return "Solid read with a couple surprises.";
    if (percentage >= 40) return "Time to catch up over coffee.";
    return "Plenty left to learn next hangout.";
  };

  const summary = serverResult ?? lastAttempt;
  const shareUrl = buildShareUrl(quiz);
  const challengeText = summary
    ? buildChallengeMessage(
        quiz.title,
        summary.score,
        summary.totalQuestions,
        summary.percentage,
        shareUrl,
      )
    : "";
  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  const handleCopyChallenge = () => {
    if (!challengeText) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(challengeText)
        .then(() => {
          setCopiedChallenge(true);
          window.setTimeout(() => setCopiedChallenge(false), 1800);
        })
        .catch(() => {});
    }
  };

  const handleNativeShare = () => {
    if (!canNativeShare || !challengeText) return;
    navigator
      .share({
        title: `FriendCheck — ${quiz.title}`,
        text: challengeText,
        url: shareUrl,
      })
      .catch(() => {});
  };

  return (
    <div className="mx-auto max-w-2xl pb-16 pt-6 sm:pt-10">
      <div className="mb-6 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onExit}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to quizzes
        </button>

        <div className="flex items-center gap-3">
          {stage === "active" && (
            <button
              type="button"
              onClick={() => setMuted((prev) => !prev)}
              aria-label={muted ? "Unmute sounds" : "Mute sounds"}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-hover-surface)] hover:text-[var(--color-ink)]"
            >
              {muted ? (
                <>
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                  Sound off
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  Sound on
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => onCopyLink(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-hover-surface)] hover:text-[var(--color-ink)]"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            Share
          </button>
        </div>
      </div>

      {loadingOwnResult && (
        <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center text-sm text-[var(--color-muted)]">
          Loading your previous score...
        </section>
      )}

      {!loadingOwnResult && stage === "intro" && (
        <section className="animate-rise rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-muted)]">
            <span>{quiz.category}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {quiz.questions.length}{" "}
              {quiz.questions.length === 1 ? "question" : "questions"}
            </span>
            <span aria-hidden="true">·</span>
            <span>By {quiz.creatorName}</span>
            {quiz.isClosed && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-crimson-ink)]">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Closed
                </span>
              </>
            )}
          </div>

          <h1 className="font-display mt-3 text-3xl font-bold leading-tight text-[var(--color-ink)] [text-wrap:balance]">
            {quiz.title}
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--color-muted)]">
            {quiz.description}
          </p>

          {isBackendQuiz && quiz.alreadySubmitted ? (
            <div className="mt-6 space-y-4 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-5 text-sm text-[var(--color-muted)]">
              <p className="font-semibold text-[var(--color-ink)]">
                {EN_COPY.play.alreadySubmittedHeading}
              </p>
              <p>{EN_COPY.play.alreadySubmittedBody}</p>
              <button
                type="button"
                onClick={() => onViewLeaderboard(quiz)}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)]"
              >
                View Leaderboard
              </button>
            </div>
          ) : isBackendQuiz && quiz.isClosed ? (
            <div className="mt-6 space-y-4 rounded-lg border border-[var(--color-crimson-ink)]/25 bg-[var(--color-crimson-soft)] p-5 text-sm text-[var(--color-ink)]">
              <p className="font-semibold text-[var(--color-crimson-ink)]">
                {EN_COPY.play.closedHeading}
              </p>
              <p className="text-[var(--color-muted)]">
                {EN_COPY.play.closedBody}
              </p>
              <button
                type="button"
                onClick={() => onViewLeaderboard(quiz)}
                className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
              >
                View Leaderboard
              </button>
            </div>
          ) : (
            <form
              onSubmit={(e) => void handleStart(e)}
              className="mt-8 space-y-4"
            >
              <div>
                <label
                  htmlFor="player-name"
                  className="block text-sm font-medium text-[var(--color-ink)]"
                >
                  Nickname{" "}
                  <span className="font-normal text-[var(--color-muted)]">
                    (optional)
                  </span>
                </label>
                <input
                  id="player-name"
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Leave blank for a guest name"
                  maxLength={32}
                  autoFocus
                  className="mt-1.5 w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3.5 py-2.5 text-base text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:bg-[var(--color-surface)] focus:outline-none"
                />
              </div>

              {startError && (
                <p
                  role="alert"
                  className="rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-crimson-ink)]"
                >
                  {startError}
                </p>
              )}

              <button
                type="submit"
                disabled={isStarting}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-3 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:opacity-60 sm:w-auto"
              >
                {isStarting ? "Starting..." : "Start Quiz"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          )}

          {!isBackendQuiz && quizLeaderboard.length > 0 && (
            <div className="mt-8 border-t border-[var(--color-hairline)] pt-6">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Top scores on this quiz
              </h2>
              <ul className="mt-3 divide-y divide-[var(--color-hairline)] text-sm">
                {quizLeaderboard.map((entry, idx) => (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between py-2"
                  >
                    <span className="text-[var(--color-ink)]">
                      <span className="mr-2.5 font-medium text-[var(--color-muted)] tabular-nums">
                        {idx + 1}.
                      </span>
                      {entry.playerName}
                    </span>
                    <span className="font-semibold text-[var(--color-ink)] tabular-nums">
                      {entry.score}/{entry.totalQuestions} · {entry.percentage}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {!loadingOwnResult && stage === "active" && currentQuestion && (
        <section className="animate-rise rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <div className="flex items-center justify-between text-xs font-medium text-[var(--color-muted)]">
            <span className="tabular-nums">
              Question {currentIndex + 1} of {quiz.questions.length}
            </span>
            <span>{playerName.trim() || "Guest player"}</span>
          </div>

          <div
            aria-hidden="true"
            className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-surface-muted)]"
          >
            <div
              className="h-full origin-left bg-[var(--color-cobalt)] transition-transform duration-200 ease-out"
              style={{ transform: `scaleX(${progressPercent / 100})` }}
            />
          </div>

          <h2 className="font-display mt-6 text-2xl font-bold leading-snug text-[var(--color-ink)] [text-wrap:balance]">
            {currentQuestion.prompt}
          </h2>

          <div className="mt-6 space-y-2.5">
            {currentQuestion.options.map((option, optionIdx) => {
              const isSelected = chosenOption === optionIdx;
              const isStarterRevealed = !isBackendQuiz && hasAnsweredCurrent;
              const isCorrectOption =
                isStarterRevealed && optionIdx === currentQuestion.correctIndex;

              let buttonStyle =
                "border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-ink)] hover:border-[var(--color-hover-border)] hover:bg-[var(--color-hover-surface)]";
              let statusText: string | null = null;

              if (isBackendQuiz) {
                if (isSelected) {
                  buttonStyle =
                    "border-[var(--color-cobalt)] bg-[var(--color-cobalt-soft)] text-[var(--color-ink)]";
                  statusText = "Selected";
                }
              } else if (isStarterRevealed) {
                if (isCorrectOption) {
                  buttonStyle =
                    "border-[var(--color-emerald-ink)] bg-[var(--color-emerald-soft)] text-[var(--color-ink)]";
                  statusText = isSelected ? "Correct" : "Answer";
                } else if (isSelected && !isCorrectOption) {
                  buttonStyle =
                    "border-[var(--color-crimson-ink)] bg-[var(--color-crimson-soft)] text-[var(--color-ink)]";
                  statusText = "Missed";
                } else {
                  buttonStyle =
                    "border-[var(--color-hairline)] bg-[var(--color-surface)] text-[var(--color-muted)] opacity-75";
                }
              }

              return (
                <button
                  key={`${currentQuestion.id}-${optionIdx}`}
                  type="button"
                  disabled={isStarterRevealed || isSubmitting}
                  onClick={() => handleSelectOption(optionIdx)}
                  className={`flex w-full cursor-pointer items-center justify-between gap-4 rounded-lg border px-4 py-3.5 text-left text-sm font-medium transition-colors disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)] sm:text-[15px] ${buttonStyle}`}
                >
                  <span className="flex items-center gap-3">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-current/20 text-xs font-semibold tabular-nums">
                      {optionIdx + 1}
                    </span>
                    <span>{option}</span>
                  </span>

                  {statusText && (
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${
                        isBackendQuiz
                          ? "text-[var(--color-cobalt)]"
                          : isCorrectOption
                            ? "text-[var(--color-emerald-ink)]"
                            : "text-[var(--color-crimson-ink)]"
                      }`}
                    >
                      {isBackendQuiz ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : isCorrectOption ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {statusText}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {submitError && (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-4 py-2.5 text-sm font-medium text-[var(--color-crimson-ink)]"
            >
              {submitError}
            </p>
          )}

          {isBackendQuiz &&
            isLastQuestion &&
            hasAnsweredCurrent &&
            turnstileEnabled && (
              <div className="mt-5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-3.5">
                <p className="mb-2 text-xs font-medium text-[var(--color-muted)]">
                  Complete the quick check below to submit your answers.
                </p>
                <TurnstileWidget
                  action="submit_attempt"
                  resetKey={turnstileResetKey}
                  onToken={setTurnstileToken}
                />
              </div>
            )}

          {hasAnsweredCurrent && (
            <div className="mt-6 flex flex-col gap-4 border-t border-[var(--color-hairline)] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-sm leading-relaxed text-[var(--color-muted)]">
                {isBackendQuiz ? (
                  "Answers are scored securely on the server when you submit the final question."
                ) : (
                  <>
                    <span
                      className={`mr-1.5 font-semibold ${
                        chosenOption === currentQuestion.correctIndex
                          ? "text-[var(--color-emerald-ink)]"
                          : "text-[var(--color-crimson-ink)]"
                      }`}
                    >
                      {chosenOption === currentQuestion.correctIndex
                        ? "Spot on."
                        : "Not quite."}
                    </span>
                    {currentQuestion.note ||
                      "Move on to the next question when ready."}
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={
                  isSubmitting ||
                  (isBackendQuiz &&
                    isLastQuestion &&
                    turnstileEnabled &&
                    !turnstileToken)
                }
                onClick={() => void handleNext()}
                className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSubmitting
                  ? "Scoring..."
                  : isLastQuestion
                    ? "Submit & See Results"
                    : "Next Question"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      )}

      {!loadingOwnResult && stage === "results" && summary && (
        <section className="animate-rise space-y-6">
          {/* Shareable Score Card */}
          <div className="overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            <div className="border-b border-[var(--color-hairline)] bg-[var(--color-cobalt-soft)] px-6 py-4 sm:px-8">
              <p className="text-xs font-semibold text-[var(--color-cobalt)]">
                FriendCheck Score Card
              </p>
              <p className="mt-0.5 text-sm font-medium text-[var(--color-ink)]">
                {quiz.title} · {summary.playerName}
              </p>
            </div>

            <div className="p-6 sm:p-8">
              <div className="flex flex-wrap items-baseline gap-4">
                <p className="font-display text-5xl font-bold tracking-tight text-[var(--color-ink)] tabular-nums">
                  {summary.score}/{summary.totalQuestions}
                </p>
                <p className="text-lg font-semibold text-[var(--color-cobalt)] tabular-nums">
                  {summary.percentage}% match
                </p>
                <p className="text-sm text-[var(--color-muted)] tabular-nums">
                  {formatDuration(summary.durationSeconds)}
                </p>
              </div>
              <p className="mt-2 text-base text-[var(--color-muted)]">
                {verdictLabel(summary.percentage)}
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-2.5">
                <a
                  href={buildWhatsAppShareUrl(challengeText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg bg-[var(--color-whatsapp)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-whatsapp)] transition-colors hover:brightness-95 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  {EN_COPY.play.shareWhatsApp}
                </a>

                <button
                  type="button"
                  onClick={handleCopyChallenge}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-action-secondary-border)] bg-[var(--color-action-secondary)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-action-secondary)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0"
                >
                  {copiedChallenge ? (
                    <>
                      <Check
                        className="h-4 w-4 text-[var(--color-emerald-ink)]"
                        aria-hidden="true"
                      />
                      Copied Challenge
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      {EN_COPY.play.shareChallenge}
                    </>
                  )}
                </button>

                {canNativeShare && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    Share
                  </button>
                )}

                {!isBackendQuiz && (
                  <button
                    type="button"
                    onClick={handleRestart}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Play Again
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onViewLeaderboard(quiz)}
                  className="cursor-pointer rounded-lg px-3.5 py-2.5 text-sm font-semibold text-[var(--color-cobalt)] transition-colors hover:bg-[var(--color-cobalt-soft)] whitespace-nowrap shrink-0"
                >
                  View Leaderboard
                </button>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              Answer Review
            </h2>
            <ol className="mt-4 divide-y divide-[var(--color-hairline)]">
              {serverResult
                ? serverResult.breakdown.map((item, idx) => (
                    <li
                      key={item.questionId}
                      className="py-4 first:pt-0 last:pb-0"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <p className="text-sm font-semibold text-[var(--color-ink)]">
                          <span className="mr-2 text-[var(--color-muted)] tabular-nums">
                            {idx + 1}.
                          </span>
                          {item.prompt}
                        </p>
                        <span
                          className={`shrink-0 text-xs font-semibold ${
                            item.isCorrect
                              ? "text-[var(--color-emerald-ink)]"
                              : "text-[var(--color-crimson-ink)]"
                          }`}
                        >
                          {item.isCorrect ? "Correct" : "Missed"}
                        </span>
                      </div>
                      <p className="mt-1.5 pl-5 text-sm text-[var(--color-muted)]">
                        Your pick:{" "}
                        <span className="text-[var(--color-ink)]">
                          {item.options[item.selectedOptionIndex] ?? "—"}
                        </span>
                        {!item.isCorrect && (
                          <>
                            {" · "}Answer:{" "}
                            <span className="font-medium text-[var(--color-emerald-ink)]">
                              {item.options[item.correctOptionIndex]}
                            </span>
                          </>
                        )}
                      </p>
                      {item.note && (
                        <p className="mt-1 pl-5 text-xs text-[var(--color-muted)]">
                          {item.note}
                        </p>
                      )}
                    </li>
                  ))
                : lastAttempt &&
                  quiz.questions.map((question, idx) => {
                    const picked = lastAttempt.answers[idx];
                    const correct = picked === question.correctIndex;
                    return (
                      <li
                        key={question.id}
                        className="py-4 first:pt-0 last:pb-0"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <p className="text-sm font-semibold text-[var(--color-ink)]">
                            <span className="mr-2 text-[var(--color-muted)] tabular-nums">
                              {idx + 1}.
                            </span>
                            {question.prompt}
                          </p>
                          <span
                            className={`shrink-0 text-xs font-semibold ${
                              correct
                                ? "text-[var(--color-emerald-ink)]"
                                : "text-[var(--color-crimson-ink)]"
                            }`}
                          >
                            {correct ? "Correct" : "Missed"}
                          </span>
                        </div>
                        <p className="mt-1.5 pl-5 text-sm text-[var(--color-muted)]">
                          Your pick:{" "}
                          <span className="text-[var(--color-ink)]">
                            {question.options[picked] ?? "—"}
                          </span>
                          {!correct && question.correctIndex !== undefined && (
                            <>
                              {" · "}Answer:{" "}
                              <span className="font-medium text-[var(--color-emerald-ink)]">
                                {question.options[question.correctIndex]}
                              </span>
                            </>
                          )}
                        </p>
                      </li>
                    );
                  })}
            </ol>
          </div>

          <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-cobalt-soft)] p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              {EN_COPY.play.createInviteHeading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted)]">
              {EN_COPY.play.createInviteBody}
            </p>
            <button
              type="button"
              onClick={onCreateQuiz}
              className="mt-5 inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-3 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] sm:w-auto"
            >
              {EN_COPY.play.createInviteCta}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </section>
        </section>
      )}
    </div>
  );
}
