import { useState } from "react";
import { ArrowRight, Check, Link2 } from "lucide-react";
import type { Quiz } from "../types";
import { COVER_IMAGES } from "../data/starterQuizzes";

interface QuizCardProps {
  quiz: Quiz;
  attemptCount: number;
  onPlay: (quiz: Quiz) => void;
  onCopyLink: (quiz: Quiz) => void;
}

export function QuizCard({
  quiz,
  attemptCount,
  onPlay,
  onCopyLink,
}: QuizCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const imageSrc = quiz.coverKey ? COVER_IMAGES[quiz.coverKey] : undefined;

  const handleCopy = () => {
    onCopyLink(quiz);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] transition-colors hover:border-[var(--color-hover-border)]">
      <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-[var(--color-hairline)] bg-[var(--color-placeholder-surface)]">
        {imageSrc && !imgFailed ? (
          <img
            src={imageSrc}
            alt={quiz.title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-[var(--color-cobalt-soft)] via-[var(--color-paper)] to-[var(--color-surface-muted)] p-5">
            <span className="text-xs font-medium text-[var(--color-cobalt)]">
              {quiz.category}
            </span>
            <p className="font-display text-2xl font-bold leading-tight text-[var(--color-ink)]">
              {quiz.title}
            </p>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--color-muted)]">
          <span>{quiz.category}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {quiz.questionCount ?? quiz.questions.length}{" "}
            {(quiz.questionCount ?? quiz.questions.length) === 1
              ? "question"
              : "questions"}
          </span>
          {(quiz.submissionCount ?? attemptCount) > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {quiz.submissionCount ?? attemptCount}{" "}
                {(quiz.submissionCount ?? attemptCount) === 1
                  ? "play"
                  : "plays"}
              </span>
            </>
          )}
        </div>

        <h3 className="font-display mt-2 text-xl font-bold leading-snug text-[var(--color-ink)]">
          {quiz.title}
        </h3>

        <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-[var(--color-muted)]">
          {quiz.description}
        </p>

        <div className="mt-auto flex items-center justify-between gap-3 pt-5">
          <button
            type="button"
            onClick={() => onPlay(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-[var(--color-cobalt)] transition-colors hover:text-[var(--color-cobalt-hover)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)]"
          >
            Play Quiz
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-cobalt)]"
          >
            {copied ? (
              <>
                <Check
                  className="h-3.5 w-3.5 text-[var(--color-emerald-ink)]"
                  aria-hidden="true"
                />
                Copied
              </>
            ) : (
              <>
                <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                Share Link
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
