import { useState, type FormEvent } from "react";
import {
  apiDeleteSupportReport,
  apiListSupportReports,
  apiSubmitSupportReport,
  apiUpdateSupportReport,
  type SupportReportRecord,
} from "../utils/api";
import { TurnstileWidget } from "./TurnstileWidget";
import { FEATURE_AVAILABILITY } from "../shared/featureAvailability";

const CATEGORIES = [
  ["bug", "Bug or technical problem"],
  ["creator_space", "Creator Space"],
  ["quiz_results", "Quiz or results"],
  ["privacy_safety", "Privacy or safety"],
  ["suggestion", "Suggestion"],
  ["other", "Other"],
] as const;

const STATUS_LABELS: Record<SupportReportRecord["status"], string> = {
  new: "New",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
};

export function SupportView() {
  const [category, setCategory] =
    useState<SupportReportRecord["category"]>("bug");
  const [description, setDescription] = useState("");
  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [adminKey, setAdminKey] = useState("");
  const [reports, setReports] = useState<SupportReportRecord[]>([]);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const result = await apiSubmitSupportReport({
        category,
        description,
        ...(email.trim() ? { email: email.trim() } : {}),
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      setReference(result.reference);
      setDescription("");
      setEmail("");
      setTurnstileToken("");
      setTurnstileReset((value) => value + 1);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not submit the report. Please try again.",
      );
      setTurnstileToken("");
      setTurnstileReset((value) => value + 1);
    } finally {
      setSubmitting(false);
    }
  }

  async function loadReports(key = adminKey) {
    setAdminBusy(true);
    setAdminError(null);
    try {
      const next = await apiListSupportReports(key);
      setReports(next);
      setAdminKey(key);
      setAdminOpen(true);
    } catch (cause) {
      setAdminError(
        cause instanceof Error
          ? cause.message
          : "Could not open the support inbox.",
      );
      setReports([]);
    } finally {
      setAdminBusy(false);
    }
  }

  async function changeStatus(
    report: SupportReportRecord,
    status: SupportReportRecord["status"],
  ) {
    setAdminBusy(true);
    setAdminError(null);
    try {
      await apiUpdateSupportReport(adminKey, report.id, status);
      setReports((current) =>
        current.map((item) =>
          item.id === report.id ? { ...item, status } : item,
        ),
      );
    } catch (cause) {
      setAdminError(
        cause instanceof Error ? cause.message : "Could not update the report.",
      );
    } finally {
      setAdminBusy(false);
    }
  }

  async function deleteReport(report: SupportReportRecord) {
    if (!window.confirm("Permanently delete this support report?")) return;
    setAdminBusy(true);
    setAdminError(null);
    try {
      await apiDeleteSupportReport(adminKey, report.id);
      setReports((current) => current.filter((item) => item.id !== report.id));
    } catch (cause) {
      setAdminError(
        cause instanceof Error ? cause.message : "Could not delete the report.",
      );
    } finally {
      setAdminBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-3xl py-10 sm:py-14">
      <div className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-cobalt)]">
          FriendCheck help
        </p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          Help & Support
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--color-muted)]">
          Find quick answers about using FriendCheck. Some support features are
          temporarily unavailable while production setup is completed.
        </p>
      </div>

      <div className="mb-8 rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:p-6">
        <h2 className="font-display text-xl font-semibold">Common questions</h2>
        <div className="mt-4 divide-y divide-[var(--color-hairline)]">
          <details className="py-3">
            <summary className="cursor-pointer text-sm font-semibold">
              Do I need an account to use FriendCheck?
            </summary>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              No. You can create and play quizzes without registering or
              providing an email address.
            </p>
          </details>
          <details className="py-3">
            <summary className="cursor-pointer text-sm font-semibold">
              How do I recover a quiz?
            </summary>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              Use the recovery code shown when you created the quiz. Keep it
              somewhere safe; it cannot be regenerated if lost.
            </p>
          </details>
          <details className="py-3">
            <summary className="cursor-pointer text-sm font-semibold">
              What is Creator Space?
            </summary>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              Creator Space is being prepared and is not available yet. It will
              provide optional device linking and creator-owned quiz management.
            </p>
          </details>
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:p-6">
        <h2 className="font-display text-xl font-semibold">Report a problem</h2>
        <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
          Describe the issue without including passwords, recovery codes,
          private quiz answers or other sensitive information.
        </p>

        {!FEATURE_AVAILABILITY.supportReports.enabled ? (
          <p
            role="status"
            className="mt-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4 text-sm leading-6 text-[var(--color-muted)]"
          >
            {FEATURE_AVAILABILITY.supportReports.reason}
          </p>
        ) : reference ? (
          <div
            role="status"
            className="mt-5 rounded-xl border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4"
          >
            <p className="font-semibold">Report submitted</p>
            <p className="mt-1 text-sm text-[var(--color-muted)]">
              Your reference is{" "}
              <strong className="text-[var(--color-ink)]">{reference}</strong>.
              Keep it if you contact us again.
            </p>
            <button
              type="button"
              onClick={() => setReference(null)}
              className="mt-3 text-sm font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
            >
              Submit another report
            </button>
          </div>
        ) : (
          <form onSubmit={submitReport} className="mt-5 space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Category</span>
              <select
                value={category}
                onChange={(event) =>
                  setCategory(
                    event.target.value as SupportReportRecord["category"],
                  )
                }
                className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2.5 text-sm"
              >
                {CATEGORIES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">What happened?</span>
              <textarea
                required
                minLength={10}
                maxLength={3000}
                rows={5}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Describe the problem and what you were trying to do..."
                className="w-full resize-y rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2.5 text-sm"
              />
              <span className="block text-right text-xs text-[var(--color-muted)]">
                {description.length}/3000
              </span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">
                Email address{" "}
                <span className="font-normal text-[var(--color-muted)]">
                  (optional)
                </span>
              </span>
              <input
                type="email"
                maxLength={254}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Only if you would like a reply"
                className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2.5 text-sm"
              />
            </label>
            <TurnstileWidget
              action="support_report"
              resetKey={turnstileReset}
              onToken={setTurnstileToken}
            />
            {error && (
              <p
                role="alert"
                className="text-sm text-[var(--color-crimson-ink)]"
              >
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Submitting..." : "Submit report"}
            </button>
          </form>
        )}
        {FEATURE_AVAILABILITY.supportReports.enabled && (
          <p className="mt-5 border-t border-[var(--color-hairline)] pt-4 text-xs leading-5 text-[var(--color-muted)]">
            Reports are stored privately for support. Email is optional and is
            used only if a reply is needed. The administrator can access and
            delete submitted reports. We do not attach your Creator Space or
            quiz identity to a report. For abuse prevention, Cloudflare edge IP
            information is processed in separate rate-limit records, not
            attached to the report.
          </p>
        )}
      </div>

      {FEATURE_AVAILABILITY.supportReports.enabled && (
        <details className="mt-8 rounded-xl border border-[var(--color-hairline)] px-4 py-3">
          <summary className="cursor-pointer text-xs font-medium text-[var(--color-muted)]">
            Support administrator
          </summary>
          <div className="mt-4 space-y-3">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Administrator key</span>
              <input
                type="password"
                autoComplete="off"
                value={adminKey}
                onChange={(event) => setAdminKey(event.target.value)}
                className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-2.5 text-sm"
              />
            </label>
            <button
              type="button"
              disabled={adminBusy || adminKey.length < 32}
              onClick={() => void loadReports()}
              className="rounded-lg border border-[var(--color-hairline)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {adminBusy ? "Opening..." : "Open inbox"}
            </button>
            {adminError && (
              <p
                role="alert"
                className="text-sm text-[var(--color-crimson-ink)]"
              >
                {adminError}
              </p>
            )}
            {adminOpen && (
              <div className="space-y-3 border-t border-[var(--color-hairline)] pt-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-semibold">Reports ({reports.length})</h3>
                  <button
                    type="button"
                    onClick={() => {
                      setAdminOpen(false);
                      setAdminKey("");
                      setReports([]);
                    }}
                    className="text-xs font-semibold text-[var(--color-cobalt)] underline"
                  >
                    Lock inbox
                  </button>
                </div>
                {reports.length === 0 && (
                  <p className="text-sm text-[var(--color-muted)]">
                    No reports found.
                  </p>
                )}
                {reports.map((report) => (
                  <article
                    key={report.id}
                    className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                        {CATEGORIES.find(
                          ([value]) => value === report.category,
                        )?.[1] ?? report.category}{" "}
                        · Ref{" "}
                        {report.id.replace(/-/g, "").slice(0, 12).toUpperCase()}
                      </span>
                      <span className="text-xs text-[var(--color-muted)]">
                        {new Date(report.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                      {report.description}
                    </p>
                    {report.email && (
                      <p className="mt-2 break-all text-xs text-[var(--color-muted)]">
                        Reply email: {report.email}
                      </p>
                    )}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Report status"
                        value={report.status}
                        disabled={adminBusy}
                        onChange={(event) =>
                          void changeStatus(
                            report,
                            event.target.value as SupportReportRecord["status"],
                          )
                        }
                        className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-2 py-1.5 text-xs"
                      >
                        {Object.entries(STATUS_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={adminBusy}
                        onClick={() => void deleteReport(report)}
                        className="text-xs font-semibold text-[var(--color-crimson-ink)] underline disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </details>
      )}
    </section>
  );
}
