import { useEffect, useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type { LeaderboardEntry, Quiz, QuizAttempt } from "../types";
import { ApiError, apiGetPublicLeaderboard } from "../utils/api";
import { formatDuration } from "../utils/share";

interface LeaderboardViewProps {
  quizzes: Quiz[];
  attempts: QuizAttempt[];
  selectedQuizId: string;
  onSelectQuizId: (quizId: string) => void;
  onPlayQuiz: (quiz: Quiz) => void;
}

export function LeaderboardView({
  quizzes,
  attempts,
  selectedQuizId,
  onSelectQuizId,
  onPlayQuiz,
}: LeaderboardViewProps) {
  const selectedQuiz = quizzes.find((q) => q.id === selectedQuizId);
  const isBackendSelected = Boolean(
    selectedQuiz && selectedQuiz.source === "backend" && selectedQuiz.slug,
  );

  const [serverEntries, setServerEntries] = useState<LeaderboardEntry[]>([]);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!isBackendSelected || !selectedQuiz?.slug) {
      setServerEntries([]);
      setServerError(null);
      setServerLoading(false);
      return;
    }

    let cancelled = false;
    setServerLoading(true);
    setServerError(null);
    apiGetPublicLeaderboard(selectedQuiz.slug)
      .then((data) => {
        if (!cancelled) {
          setServerEntries(data.entries);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setServerError(
            err instanceof ApiError
              ? err.message
              : "Could not load rankings right now.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setServerLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isBackendSelected, selectedQuiz?.slug]);

  const localAttempts = useMemo(() => {
    const base =
      selectedQuizId === "all"
        ? attempts
        : attempts.filter((a) => a.quizId === selectedQuizId);
    return [...base].sort(
      (a, b) =>
        b.percentage - a.percentage ||
        b.score - a.score ||
        a.durationSeconds - b.durationSeconds,
    );
  }, [attempts, selectedQuizId]);

  const activeQuiz = selectedQuiz ?? quizzes[0];

  return (
    <div className="space-y-8 pb-16 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            Leaderboard
          </h1>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {isBackendSelected
              ? "Live rankings from the server. Individual answer picks stay private."
              : "Select a live quiz for shared rankings, or browse your local starter pack plays."}
          </p>
        </div>

        <div className="w-full sm:w-72">
          <label htmlFor="leaderboard-filter" className="sr-only">
            Filter leaderboard by quiz
          </label>
          <select
            id="leaderboard-filter"
            value={selectedQuizId}
            onChange={(e) => onSelectQuizId(e.target.value)}
            className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2.5 text-sm font-medium text-[var(--color-ink)] focus:border-[var(--color-cobalt)] focus:outline-none"
          >
            <option value="all">All Local Plays</option>
            {quizzes.map((quiz) => (
              <option key={quiz.id} value={quiz.id}>
                {quiz.title}
                {quiz.source === "backend" ? " (Live)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isBackendSelected ? (
        serverLoading ? (
          <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center text-sm text-[var(--color-muted)]">
            Loading live leaderboard...
          </div>
        ) : serverError ? (
          <div
            role="alert"
            className="rounded-xl border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] p-6 text-sm font-medium text-[var(--color-crimson-ink)]"
          >
            {serverError}
          </div>
        ) : serverEntries.length === 0 ? (
          <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
            <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
              No submissions yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-muted)]">
              Play this quiz first or share its link with friends to populate
              the rankings.
            </p>
            {activeQuiz && !activeQuiz.isClosed && (
              <button
                type="button"
                onClick={() => onPlayQuiz(activeQuiz)}
                className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
              >
                Play {activeQuiz.title}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </section>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            <table className="w-full min-w-[460px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--color-hairline)] text-xs font-semibold text-[var(--color-muted)]">
                  <th className="px-5 py-3.5">Rank</th>
                  <th className="px-5 py-3.5">Player</th>
                  <th className="px-5 py-3.5 text-right">Score</th>
                  <th className="px-5 py-3.5 text-right">Accuracy</th>
                  <th className="px-5 py-3.5 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-hairline)]">
                {serverEntries.map((entry) => (
                  <tr
                    key={`${entry.rank}-${entry.playerName}-${entry.completedAt}`}
                    className="transition-colors hover:bg-[var(--color-paper)]"
                  >
                    <td className="px-5 py-3.5 font-semibold text-[var(--color-muted)] tabular-nums">
                      {entry.rank}
                    </td>
                    <td className="px-5 py-3.5 font-medium text-[var(--color-ink)]">
                      {entry.playerName}
                    </td>
                    <td className="px-5 py-3.5 text-right font-medium text-[var(--color-ink)] tabular-nums">
                      {entry.score}/{entry.totalQuestions}
                    </td>
                    <td className="px-5 py-3.5 text-right font-semibold text-[var(--color-cobalt)] tabular-nums">
                      {entry.percentage}%
                    </td>
                    <td className="px-5 py-3.5 text-right text-[var(--color-muted)] tabular-nums">
                      {formatDuration(entry.durationSeconds)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : localAttempts.length === 0 ? (
        <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
          <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
            No scores recorded yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-muted)]">
            Finish a quiz to claim the top spot on the board.
          </p>
          {activeQuiz && (
            <button
              type="button"
              onClick={() => onPlayQuiz(activeQuiz)}
              className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
            >
              Play {activeQuiz.title}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </section>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
          <table className="w-full min-w-[540px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--color-hairline)] text-xs font-semibold text-[var(--color-muted)]">
                <th className="px-5 py-3.5">Rank</th>
                <th className="px-5 py-3.5">Player</th>
                <th className="px-5 py-3.5">Quiz</th>
                <th className="px-5 py-3.5 text-right">Score</th>
                <th className="px-5 py-3.5 text-right">Accuracy</th>
                <th className="px-5 py-3.5 text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-hairline)]">
              {localAttempts.map((entry, idx) => (
                <tr
                  key={entry.id}
                  className="transition-colors hover:bg-[var(--color-paper)]"
                >
                  <td className="px-5 py-3.5 font-semibold text-[var(--color-muted)] tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="px-5 py-3.5 font-medium text-[var(--color-ink)]">
                    {entry.playerName}
                  </td>
                  <td className="px-5 py-3.5 text-[var(--color-muted)]">
                    {entry.quizTitle}
                  </td>
                  <td className="px-5 py-3.5 text-right font-medium text-[var(--color-ink)] tabular-nums">
                    {entry.score}/{entry.totalQuestions}
                  </td>
                  <td className="px-5 py-3.5 text-right font-semibold text-[var(--color-cobalt)] tabular-nums">
                    {entry.percentage}%
                  </td>
                  <td className="px-5 py-3.5 text-right text-[var(--color-muted)] tabular-nums">
                    {formatDuration(entry.durationSeconds)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
