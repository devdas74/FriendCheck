import { useMemo, useState } from "react";
import { ArrowRight, Link2 } from "lucide-react";
import type { Quiz, QuizAttempt, QuizCategory } from "../types";
import { COVER_IMAGES, QUIZ_CATEGORIES } from "../data/starterQuizzes";
import { EN_COPY } from "../i18n/en";
import { extractQuizSlug } from "../utils/share";
import { QuizCard } from "./QuizCard";

interface DiscoverViewProps {
  quizzes: Quiz[];
  attempts: QuizAttempt[];
  onPlayQuiz: (quiz: Quiz) => void;
  onOpenBySlug: (slug: string) => void;
  onCreateQuiz: () => void;
  onCopyLink: (quiz: Quiz) => void;
}

export function DiscoverView({
  quizzes,
  attempts,
  onPlayQuiz,
  onOpenBySlug,
  onCreateQuiz,
  onCopyLink,
}: DiscoverViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<
    "All" | QuizCategory
  >("All");
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [linkInput, setLinkInput] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  const attemptCountByQuiz = useMemo(() => {
    const map = new Map<string, number>();
    for (const attempt of attempts) {
      map.set(attempt.quizId, (map.get(attempt.quizId) ?? 0) + 1);
    }
    return map;
  }, [attempts]);

  const filteredQuizzes = useMemo(() => {
    if (selectedCategory === "All") return quizzes;
    return quizzes.filter((q) => q.category === selectedCategory);
  }, [quizzes, selectedCategory]);

  const publicCustomCount = useMemo(
    () => quizzes.filter((q) => !q.isStarter).length,
    [quizzes],
  );

  const averageScore = useMemo(() => {
    if (attempts.length === 0) return null;
    const total = attempts.reduce((sum, item) => sum + item.percentage, 0);
    return Math.round(total / attempts.length);
  }, [attempts]);

  const firstQuiz = quizzes[0];

  const handleOpenLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const slug = extractQuizSlug(linkInput);
    if (!slug) {
      setLinkError(EN_COPY.discover.openLinkError);
      return;
    }
    setLinkError(null);
    onOpenBySlug(slug);
    setLinkInput("");
  };

  return (
    <div className="space-y-12 pb-16">
      <section className="grid grid-cols-1 gap-8 pt-6 lg:grid-cols-12 lg:items-stretch lg:gap-10 lg:pt-10">
        <div className="flex flex-col justify-center lg:col-span-6">
          <p className="text-sm font-medium text-[var(--color-cobalt)]">
            {EN_COPY.discover.eyebrow}
          </p>
          <h1 className="font-display mt-3 text-[clamp(2.4rem,4.4vw,3.75rem)] font-bold leading-[1.06] tracking-tight text-[var(--color-ink)] [text-wrap:balance]">
            {EN_COPY.discover.headline}
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--color-muted)] sm:text-lg">
            {EN_COPY.discover.subhead}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onCreateQuiz}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[var(--color-cobalt)] px-5 py-3 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)]"
            >
              Create a Quiz
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>

            {firstQuiz && (
              <button
                type="button"
                onClick={() => onPlayQuiz(firstQuiz)}
                className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-5 py-3 text-sm font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)]"
              >
                Play a Starter Quiz
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="h-full overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-placeholder-surface)]">
            {!heroImgFailed ? (
              <img
                src={COVER_IMAGES.hero}
                alt="Three friends laughing around a cafe table with trivia cards and coffee"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="h-full min-h-[260px] w-full object-cover lg:h-full"
              />
            ) : (
              <div className="flex h-full min-h-[260px] items-center justify-center bg-[var(--color-cobalt-soft)] p-8 text-center">
                <p className="font-display text-2xl font-bold text-[var(--color-ink)]">
                  Gather your friends and start the check.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>

      <section
        aria-label="Workspace overview and direct link"
        className="grid grid-cols-1 gap-6 border-y border-[var(--color-hairline)] py-6 lg:grid-cols-12 lg:items-center"
      >
        <div className="grid grid-cols-3 gap-4 lg:col-span-6">
          <div>
            <p className="text-xs font-medium text-[var(--color-muted)]">
              Public quizzes
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
              {quizzes.length}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--color-muted)]">
              Community live
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
              {publicCustomCount}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-[var(--color-muted)]">
              Your plays
            </p>
            <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
              {attempts.length}
              {averageScore !== null && (
                <span className="ml-1.5 font-sans text-xs font-normal text-[var(--color-muted)]">
                  ({averageScore}%)
                </span>
              )}
            </p>
          </div>
        </div>

        <form onSubmit={handleOpenLinkSubmit} className="lg:col-span-6">
          <label
            htmlFor="open-quiz-link"
            className="block text-xs font-semibold text-[var(--color-ink)]"
          >
            {EN_COPY.discover.openLinkHeading}
          </label>
          <div className="mt-1.5 flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Link2
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]"
                aria-hidden="true"
              />
              <input
                id="open-quiz-link"
                type="text"
                value={linkInput}
                onChange={(e) => {
                  setLinkInput(e.target.value);
                  if (linkError) setLinkError(null);
                }}
                placeholder={EN_COPY.discover.openLinkPlaceholder}
                className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] py-2 pl-9 pr-3 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="cursor-pointer rounded-lg bg-[var(--color-ink)] px-4 py-2 text-xs font-semibold text-[var(--color-paper)] transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
            >
              {EN_COPY.discover.openLinkCta}
            </button>
          </div>
          {linkError && (
            <p
              role="alert"
              className="mt-1.5 text-xs font-medium text-[var(--color-crimson-ink)]"
            >
              {linkError}
            </p>
          )}
        </form>
      </section>

      <section className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--color-ink)] sm:text-3xl">
              Starter Packs & Public Quizzes
            </h2>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              Private quizzes stay hidden here and open only with their direct
              share link.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter quizzes by category"
            className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1"
          >
            {(["All", ...QUIZ_CATEGORIES] as const).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(cat)}
                  className={`cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)] ${
                    active
                      ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs"
                      : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {filteredQuizzes.length > 0 ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredQuizzes.map((quiz) => (
              <QuizCard
                key={quiz.id}
                quiz={quiz}
                attemptCount={attemptCountByQuiz.get(quiz.id) ?? 0}
                onPlay={onPlayQuiz}
                onCopyLink={onCopyLink}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
            <p className="font-display text-lg font-bold text-[var(--color-ink)]">
              No quizzes in {selectedCategory} yet
            </p>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              Create the first one and send it to your friends.
            </p>
            <button
              type="button"
              onClick={onCreateQuiz}
              className="mt-5 cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-sm font-medium text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
            >
              Create Quiz
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
