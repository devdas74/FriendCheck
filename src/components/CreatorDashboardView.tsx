import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Globe,
  Link2,
  Lock,
  LogOut,
  MessageCircle,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { CreatorDashboard, Quiz } from "../types";
import {
  buildShareUrl,
  buildWhatsAppShareUrl,
  formatDuration,
  formatRelativeDate,
} from "../utils/share";

interface CreatorDashboardViewProps {
  dashboard: CreatorDashboard;
  isBusy: boolean;
  onBack: () => void;
  onCopyLink: (quiz: Quiz) => void;
  onEdit: (quiz: Quiz) => void;
  onToggleClosed: (quiz: Quiz) => void;
  onTogglePublic: (quiz: Quiz) => void;
  onDelete: (quiz: Quiz) => void;
  onLogout: (quiz: Quiz) => void;
  onParticipantPageChange: (page: number) => void;
}

type DashboardTab = "leaderboard" | "participants" | "key";

export function CreatorDashboardView({
  dashboard,
  isBusy,
  onBack,
  onCopyLink,
  onEdit,
  onToggleClosed,
  onTogglePublic,
  onDelete,
  onLogout,
  onParticipantPageChange,
}: CreatorDashboardViewProps) {
  const { quiz, stats, leaderboard, participants, participantPagination } =
    dashboard;
  const [tab, setTab] = useState<DashboardTab>("leaderboard");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedAttemptId, setExpandedAttemptId] = useState<string | null>(
    null,
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const shareUrl = buildShareUrl(quiz);
  const whatsAppInviteUrl = buildWhatsAppShareUrl(
    `Take my FriendCheck quiz "${quiz.title}" and see how well you know me: ${shareUrl}`,
  );

  const filteredParticipants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return participants;
    return participants.filter((p) => p.playerName.toLowerCase().includes(q));
  }, [participants, searchQuery]);

  return (
    <div className="space-y-8 pb-16 pt-6 sm:pt-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-[var(--color-muted)] transition-colors hover:text-[var(--color-ink)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to My Quizzes
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => onLogout(quiz)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-muted)] transition-colors hover:border-[var(--color-hover-border)] hover:text-[var(--color-ink)] disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Lock & sign out
        </button>
      </div>

      <section className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--color-muted)]">
          <span>{quiz.category}</span>
          <span aria-hidden="true">·</span>
          <span>By {quiz.creatorName}</span>
          <span aria-hidden="true">·</span>
          <span>
            {quiz.isPublic ? "Listed on Discover" : "Private link only"}
          </span>
          <span aria-hidden="true">·</span>
          <span
            className={
              quiz.isClosed
                ? "font-semibold text-[var(--color-crimson-ink)]"
                : "text-[var(--color-emerald-ink)] font-medium"
            }
          >
            {quiz.isClosed ? "Closed" : "Open for answers"}
          </span>
          {quiz.isLocked && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-medium text-[var(--color-ink)]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Questions locked
              </span>
            </>
          )}
        </div>

        <h1 className="font-display mt-2.5 text-3xl font-bold tracking-tight text-[var(--color-ink)]">
          {quiz.title}
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[var(--color-muted)]">
          {quiz.description}
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onCopyLink(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[var(--color-cobalt)] px-4 py-2 text-xs font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)]"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            Copy Share Link
          </button>

          <a
            href={whatsAppInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)]"
          >
            <MessageCircle
              className="h-3.5 w-3.5 text-[var(--color-emerald-ink)]"
              aria-hidden="true"
            />
            WhatsApp Invite
          </a>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onEdit(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:opacity-50"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            {quiz.isLocked ? "Edit Details" : "Edit Quiz"}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onTogglePublic(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:opacity-50"
          >
            {quiz.isPublic ? (
              <>
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                Make Private
              </>
            ) : (
              <>
                <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                List on Discover
              </>
            )}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={() => onToggleClosed(quiz)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-3.5 py-2 text-xs font-medium text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:opacity-50"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            {quiz.isClosed ? "Reopen Quiz" : "Close Quiz"}
          </button>

          {!confirmingDelete ? (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setConfirmingDelete(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-[var(--color-muted)] transition-colors hover:bg-[var(--color-crimson-soft)] hover:text-[var(--color-crimson-ink)] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-crimson-ink)]/30 bg-[var(--color-crimson-soft)] px-3 py-1.5">
              <span className="max-w-xs text-xs font-medium text-[var(--color-crimson-ink)]">
                Delete now? The quiz will be hidden and closed. You can restore
                it using the quiz link or ID and recovery code within 30 days; after that, its quiz
                and participant records are permanently deleted. If you lose the recovery code, restoration is not possible.
              </span>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => onDelete(quiz)}
                className="cursor-pointer rounded bg-[var(--color-crimson-ink)] px-2.5 py-1 text-xs font-semibold text-[var(--color-on-crimson)] hover:opacity-90 disabled:opacity-50"
              >
                Confirm
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setConfirmingDelete(false)}
                className="cursor-pointer rounded px-2 py-1 text-xs font-medium text-[var(--color-ink)] hover:bg-[var(--color-hover-surface)]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      <section
        aria-label="Quiz statistics"
        className="grid grid-cols-2 gap-6 border-y border-[var(--color-hairline)] py-6 sm:grid-cols-4"
      >
        <div>
          <p className="text-xs font-medium text-[var(--color-muted)]">
            Submissions
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
            {stats.totalSubmissions}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-[var(--color-muted)]">
            Average accuracy
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[var(--color-cobalt)] tabular-nums">
            {stats.averagePercentage !== null
              ? `${stats.averagePercentage}%`
              : "—"}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-[var(--color-muted)]">
            Highest score
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
            {stats.highestScore !== null
              ? `${stats.highestScore}/${quiz.questions.length}`
              : "—"}
          </p>
        </div>
        <div>
          <p className="text-xs font-medium text-[var(--color-muted)]">
            Fastest finish
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[var(--color-ink)] tabular-nums">
            {stats.fastestDurationSeconds !== null
              ? formatDuration(stats.fastestDurationSeconds)
              : "—"}
          </p>
        </div>
      </section>

      <div className="space-y-5">
        <div
          role="tablist"
          aria-label="Dashboard sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1"
        >
          {(
            [
              { id: "leaderboard", label: "Leaderboard" },
              {
                id: "participants",
                label: `Participants (${participantPagination.totalParticipants})`,
              },
              {
                id: "key",
                label: `Answer Key (${quiz.questions.length})`,
              },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`cursor-pointer rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-xs"
                    : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {tab === "leaderboard" &&
          (leaderboard.length === 0 ? (
            <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center">
              <p className="font-display text-lg font-bold text-[var(--color-ink)]">
                Waiting for the first friend
              </p>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                Copy the share link or send a WhatsApp invite to start
                collecting scores.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
              <table className="w-full min-w-[480px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-hairline)] text-xs font-semibold text-[var(--color-muted)]">
                    <th className="px-5 py-3.5">Rank</th>
                    <th className="px-5 py-3.5">Friend</th>
                    <th className="px-5 py-3.5 text-right">Score</th>
                    <th className="px-5 py-3.5 text-right">Accuracy</th>
                    <th className="px-5 py-3.5 text-right">Time</th>
                    <th className="px-5 py-3.5 text-right">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-hairline)]">
                  {leaderboard.map((entry) => (
                    <tr
                      key={`${entry.rank}-${entry.playerName}-${entry.completedAt}`}
                      className="hover:bg-[var(--color-paper)]"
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
                      <td className="px-5 py-3.5 text-right text-xs text-[var(--color-muted)]">
                        {formatRelativeDate(entry.completedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}

        {tab === "participants" && (
          <div className="space-y-4">
            {participants.length > 0 && (
              <div className="relative max-w-xs">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]"
                  aria-hidden="true"
                />
                <label htmlFor="participant-search" className="sr-only">
                  Search participants by name
                </label>
                <input
                  id="participant-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter this page by friend name..."
                  className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] py-2 pl-9 pr-3 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-placeholder)] focus:border-[var(--color-cobalt)] focus:outline-none"
                />
              </div>
            )}

            {filteredParticipants.length === 0 ? (
              <div className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-10 text-center text-sm text-[var(--color-muted)]">
                {participants.length === 0
                  ? "No one has submitted answers yet."
                  : "No participants match that name."}
              </div>
            ) : (
              <div className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
                {filteredParticipants.map((participant) => {
                  const isOpen = expandedAttemptId === participant.attemptId;
                  return (
                    <div key={participant.attemptId}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedAttemptId(
                            isOpen ? null : participant.attemptId,
                          )
                        }
                        className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-[var(--color-paper)]"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-[var(--color-ink)]">
                            {participant.playerName}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--color-muted)] tabular-nums">
                            {formatRelativeDate(participant.completedAt)} ·{" "}
                            {formatDuration(participant.durationSeconds)}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-3">
                          <span className="text-sm font-semibold text-[var(--color-ink)] tabular-nums">
                            {participant.score}/{participant.totalQuestions}
                          </span>
                          <span className="text-xs font-semibold text-[var(--color-cobalt)] tabular-nums">
                            {participant.percentage}%
                          </span>
                          {isOpen ? (
                            <ChevronUp
                              className="h-4 w-4 text-[var(--color-muted)]"
                              aria-hidden="true"
                            />
                          ) : (
                            <ChevronDown
                              className="h-4 w-4 text-[var(--color-muted)]"
                              aria-hidden="true"
                            />
                          )}
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-[var(--color-hairline)] bg-[var(--color-paper)] px-5 py-4">
                          <ol className="space-y-3 text-sm">
                            {participant.answers.map((ans, idx) => (
                              <li
                                key={ans.questionId}
                                className="flex flex-col gap-0.5"
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <span className="font-medium text-[var(--color-ink)]">
                                    <span className="mr-1.5 text-[var(--color-muted)] tabular-nums">
                                      {idx + 1}.
                                    </span>
                                    {ans.prompt}
                                  </span>
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${
                                      ans.isCorrect
                                        ? "text-[var(--color-emerald-ink)]"
                                        : "text-[var(--color-crimson-ink)]"
                                    }`}
                                  >
                                    {ans.isCorrect ? (
                                      <>
                                        <Check
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        Correct
                                      </>
                                    ) : (
                                      <>
                                        <X
                                          className="h-3.5 w-3.5"
                                          aria-hidden="true"
                                        />
                                        Missed
                                      </>
                                    )}
                                  </span>
                                </div>
                                <p className="pl-5 text-xs text-[var(--color-muted)]">
                                  Picked:{" "}
                                  <span className="text-[var(--color-ink)]">
                                    {ans.options[ans.selectedOptionIndex] ??
                                      "—"}
                                  </span>
                                  {!ans.isCorrect && (
                                    <>
                                      {" · "}Correct:{" "}
                                      <span className="font-medium text-[var(--color-emerald-ink)]">
                                        {ans.options[ans.correctOptionIndex]}
                                      </span>
                                    </>
                                  )}
                                </p>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-hairline)] pt-4">
              <p className="text-xs text-[var(--color-muted)] tabular-nums">
                Showing{" "}
                {participantPagination.totalParticipants === 0
                  ? 0
                  : (participantPagination.page - 1) *
                      participantPagination.pageSize +
                    1}
                –
                {Math.min(
                  participantPagination.page * participantPagination.pageSize,
                  participantPagination.totalParticipants,
                )}{" "}
                of {participantPagination.totalParticipants}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || participantPagination.page <= 1}
                  onClick={() =>
                    onParticipantPageChange(participantPagination.page - 1)
                  }
                  className="rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <span className="text-xs text-[var(--color-muted)] tabular-nums">
                  Page {participantPagination.page} of{" "}
                  {participantPagination.totalPages}
                </span>
                <button
                  type="button"
                  disabled={
                    isBusy ||
                    participantPagination.page >=
                      participantPagination.totalPages
                  }
                  onClick={() =>
                    onParticipantPageChange(participantPagination.page + 1)
                  }
                  className="rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-xs font-semibold text-[var(--color-ink)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "key" && (
          <div className="divide-y divide-[var(--color-hairline)] overflow-hidden rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)]">
            {quiz.questions.map((question, idx) => (
              <div key={question.id} className="p-5 sm:p-6">
                <p className="text-xs font-semibold text-[var(--color-muted)] tabular-nums">
                  Question {idx + 1}
                </p>
                <p className="mt-1 font-display text-lg font-bold text-[var(--color-ink)]">
                  {question.prompt}
                </p>
                <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {question.options.map((opt, optIdx) => {
                    const isCorrect = optIdx === question.correctIndex;
                    return (
                      <li
                        key={`${question.id}-opt-${optIdx}`}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${
                          isCorrect
                            ? "border-[var(--color-emerald-ink)] bg-[var(--color-emerald-soft)] font-medium text-[var(--color-ink)]"
                            : "border-[var(--color-hairline)] bg-[var(--color-paper)] text-[var(--color-muted)]"
                        }`}
                      >
                        <span>{opt}</span>
                        {isCorrect && (
                          <Check
                            className="h-4 w-4 shrink-0 text-[var(--color-emerald-ink)]"
                            aria-hidden="true"
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
                {question.note && (
                  <p className="mt-2.5 text-xs text-[var(--color-muted)]">
                    Post-submit note: {question.note}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
