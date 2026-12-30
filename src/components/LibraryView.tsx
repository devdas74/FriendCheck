import { useMemo } from 'react';
import { ArrowRight, Link2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Quiz, QuizAttempt } from '../types';

interface LibraryViewProps {
  customQuizzes: Quiz[];
  attempts: QuizAttempt[];
  onCreate: () => void;
  onPlay: (quiz: Quiz) => void;
  onEdit: (quiz: Quiz) => void;
  onDelete: (quizId: string) => void;
  onCopyLink: (quiz: Quiz) => void;
}

export function LibraryView({
  customQuizzes,
  attempts,
  onCreate,
  onPlay,
  onEdit,
  onDelete,
  onCopyLink,
}: LibraryViewProps) {
  const attemptStats = useMemo(() => {
    const map = new Map<string, { count: number; avg: number }>();
    const grouped = new Map<string, number[]>();
    for (const a of attempts) {
      const list = grouped.get(a.quizId) ?? [];
      list.push(a.percentage);
      grouped.set(a.quizId, list);
    }
    grouped.forEach((scores, quizId) => {
      const sum = scores.reduce((acc, s) => acc + s, 0);
      map.set(quizId, { count: scores.length, avg: Math.round(sum / scores.length) });
    });
    return map;
  }, [attempts]);

  const recentAttempts = useMemo(
    () =>
      [...attempts]
        .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
        .slice(0, 6),
    [attempts],
  );

  return (
    <div className="space-y-10 pb-16 pt-6 sm:pt-10">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[var(--color-ink)]">
            My Quizzes
          </h1>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            Manage the quizzes you built or saved from shared links. Saved locally in your browser.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreate}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-cobalt)] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Quiz
        </button>
      </div>

      {customQuizzes.length === 0 ? (
        <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
          <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
            No custom quizzes yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--color-muted)]">
            Build your first quiz in under a minute. Every saved quiz gets a shareable link you
            can drop directly into a group chat.
          </p>
          <button
            type="button"
            onClick={onCreate}
            className="mt-6 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-cobalt-hover)]"
          >
            Create Your First Quiz
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      ) : (
        <section className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
          {customQuizzes.map((quiz) => {
            const stats = attemptStats.get(quiz.id);
            return (
              <div
                key={quiz.id}
                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-muted)]">
                    <span>{quiz.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {quiz.questions.length}{' '}
                      {quiz.questions.length === 1 ? 'question' : 'questions'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {stats ? `${stats.count} plays (${stats.avg}% avg)` : 'No plays yet'}
                    </span>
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
                    onClick={() => onPlay(quiz)}
                    className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap"
                  >
                    Play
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
                    onClick={() => onEdit(quiz)}
                    aria-label={`Edit ${quiz.title}`}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)]"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(quiz.id)}
                    aria-label={`Delete ${quiz.title}`}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-crimson-soft)] hover:text-[var(--color-crimson-ink)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {recentAttempts.length > 0 && (
        <section className="space-y-4">
          <h2 className="font-display text-xl font-bold text-[var(--color-ink)]">
            Recent Plays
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
                  <p className="text-xs text-[var(--color-muted)]">{attempt.playerName}</p>
                </div>
                <p className="shrink-0 font-semibold text-[var(--color-ink)] tabular-nums">
                  {attempt.score}/{attempt.totalQuestions} · {attempt.percentage}%
                </p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
