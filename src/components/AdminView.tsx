import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  apiDeleteSupportReport,
  apiListSupportReports,
  apiLoginAdmin,
  apiLogoutAdmin,
  apiUpdateSupportReport,
  type SupportReportRecord,
} from "../utils/api";
import { FEATURE_AVAILABILITY } from "../shared/featureAvailability";

type AdminSection = "overview" | "reports" | "testing";

interface AdminViewProps {
  authenticated: boolean;
  checkingSession: boolean;
  configured: boolean;
  onAuthenticatedChange: (authenticated: boolean) => void;
  onOpenCreatorSpace: () => void;
}

const CATEGORY_LABELS: Record<SupportReportRecord["category"], string> = {
  bug: "Bug or technical problem",
  creator_space: "Creator Space",
  quiz_results: "Quiz or results",
  privacy_safety: "Privacy or safety",
  suggestion: "Suggestion",
  other: "Other",
};

const STATUS_LABELS: Record<SupportReportRecord["status"], string> = {
  new: "New",
  investigating: "Investigating",
  resolved: "Resolved",
  closed: "Closed",
};

export function AdminView({
  authenticated,
  checkingSession,
  configured,
  onAuthenticatedChange,
  onOpenCreatorSpace,
}: AdminViewProps) {
  const [section, setSection] = useState<AdminSection>(() =>
    window.location.pathname === "/admin/reports" ? "reports" : "overview",
  );
  const [accessKey, setAccessKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reports, setReports] = useState<SupportReportRecord[]>([]);
  const [reportsLoaded, setReportsLoaded] = useState(false);

  useEffect(() => {
    if (authenticated && section === "reports" && !reportsLoaded) {
      void loadReports();
    }
  }, [authenticated, section, reportsLoaded]);

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiLoginAdmin(accessKey);
      setAccessKey("");
      onAuthenticatedChange(true);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Administrator sign-in failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError(null);
    try {
      await apiLogoutAdmin();
      setReports([]);
      setReportsLoaded(false);
      onAuthenticatedChange(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
    } finally {
      setBusy(false);
    }
  }

  async function loadReports() {
    setBusy(true);
    setError(null);
    try {
      const next = await apiListSupportReports();
      setReports(next);
      setReportsLoaded(true);
    } catch (cause) {
      setError(
        cause instanceof ApiError && cause.status === 401
          ? "Administrator session expired. Sign in again."
          : cause instanceof Error
            ? cause.message
            : "Could not load support reports.",
      );
      if (cause instanceof ApiError && cause.status === 401) {
        onAuthenticatedChange(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(
    report: SupportReportRecord,
    status: SupportReportRecord["status"],
  ) {
    setBusy(true);
    setError(null);
    try {
      await apiUpdateSupportReport("", report.id, status);
      setReports((current) =>
        current.map((item) =>
          item.id === report.id ? { ...item, status } : item,
        ),
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not update report.",
      );
      if (cause instanceof ApiError && cause.status === 401) {
        onAuthenticatedChange(false);
      }
    } finally {
      setBusy(false);
    }
  }

  async function deleteReport(report: SupportReportRecord) {
    if (!window.confirm("Permanently delete this support report?")) return;
    setBusy(true);
    setError(null);
    try {
      await apiDeleteSupportReport("", report.id);
      setReports((current) => current.filter((item) => item.id !== report.id));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not delete report.",
      );
      if (cause instanceof ApiError && cause.status === 401) {
        onAuthenticatedChange(false);
      }
    } finally {
      setBusy(false);
    }
  }

  if (checkingSession) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4">
        <p role="status" className="text-sm text-[var(--color-muted)]">
          Checking administrator session…
        </p>
      </main>
    );
  }

  if (!configured) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4 py-10">
        <section className="w-full rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-cobalt)]">
            FriendCheck private area
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold">
            Administrator access
          </h1>
          <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
            Administrator access is not configured for this environment. The
            site operator must configure the encrypted server-side
            ADMIN_ACCESS_KEY secret before signing in.
          </p>
          <a
            href="/"
            className="mt-6 inline-flex rounded-lg border border-[var(--color-hairline)] px-4 py-2 text-sm font-semibold"
          >
            Return to FriendCheck
          </a>
        </section>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4 py-10">
        <section className="w-full rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-cobalt)]">
            FriendCheck private area
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold">
            Administrator sign in
          </h1>
          <p className="mt-3 text-sm leading-6 text-[var(--color-muted)]">
            This area is restricted to the site administrator.
          </p>
          <form onSubmit={submitLogin} className="mt-6 space-y-4">
            <label className="block space-y-1.5">
              <span className="text-sm font-semibold">
                Administrator access key
              </span>
              <input
                type="password"
                autoComplete="current-password"
                required
                minLength={32}
                maxLength={512}
                value={accessKey}
                onChange={(event) => setAccessKey(event.target.value)}
                className="w-full rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-3 py-3 text-sm"
              />
            </label>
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
              disabled={busy || accessKey.length < 32}
              className="w-full rounded-lg bg-[var(--color-cobalt)] px-4 py-3 text-sm font-semibold text-[var(--color-on-cobalt)] disabled:opacity-50"
            >
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <a
            href="/"
            className="mt-5 inline-flex text-sm font-semibold text-[var(--color-muted)] underline underline-offset-4"
          >
            Return to FriendCheck
          </a>
        </section>
      </main>
    );
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--color-hairline)] pb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--color-cobalt)]">
            Private site operations
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">
            Administrator control centre
          </h1>
          <p className="mt-2 text-sm text-[var(--color-muted)]">
            Private tools for operating and testing FriendCheck.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void signOut()}
          className="rounded-lg border border-[var(--color-hairline)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          Sign out
        </button>
      </header>

      <nav
        aria-label="Administrator sections"
        className="mt-6 flex flex-wrap gap-2"
      >
        {(
          [
            ["overview", "Overview"],
            ["reports", "Support reports"],
            ["testing", "Feature testing"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-current={section === value ? "page" : undefined}
            onClick={() => {
              setError(null);
              setSection(value);
              window.history.replaceState(
                {},
                "",
                value === "reports" ? "/admin/reports" : "/admin",
              );
            }}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${section === value ? "bg-[var(--color-ink)] text-[var(--color-paper)]" : "border border-[var(--color-hairline)] text-[var(--color-muted)]"}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {error && (
        <p
          role="alert"
          className="mt-5 rounded-lg border border-[var(--color-crimson-ink)]/30 p-3 text-sm text-[var(--color-crimson-ink)]"
        >
          {error}
        </p>
      )}

      {section === "overview" && (
        <section className="mt-8 grid gap-4 sm:grid-cols-2">
          <article className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5">
            <h2 className="font-display text-xl font-semibold">
              Support reports
            </h2>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              Review incoming reports, update their status, and remove reports
              when appropriate.
            </p>
            <button
              type="button"
              onClick={() => setSection("reports")}
              className="mt-4 text-sm font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
            >
              Open reports
            </button>
          </article>
          <article className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5">
            <h2 className="font-display text-xl font-semibold">
              Feature testing
            </h2>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              Open gated features in this authenticated administrator session
              without changing public availability.
            </p>
            <button
              type="button"
              onClick={() => setSection("testing")}
              className="mt-4 text-sm font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
            >
              Open testing tools
            </button>
          </article>
          <article className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5 sm:col-span-2">
            <h2 className="font-display text-xl font-semibold">
              Public readiness gates
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-[var(--color-muted)]">
              <li>
                Creator Space:{" "}
                {FEATURE_AVAILABILITY.creatorSpace.enabled
                  ? "Publicly enabled"
                  : "Restricted for public visitors"}
              </li>
              <li>
                Google Drive:{" "}
                {FEATURE_AVAILABILITY.googleDrive.enabled
                  ? "Publicly enabled"
                  : "Restricted for public visitors"}
              </li>
              <li>
                Support reports:{" "}
                {FEATURE_AVAILABILITY.supportReports.enabled
                  ? "Publicly enabled"
                  : "Restricted for public visitors"}
              </li>
            </ul>
          </article>
        </section>
      )}

      {section === "reports" && (
        <section className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-semibold">
                Support reports
              </h2>
              <p className="mt-1 text-sm text-[var(--color-muted)]">
                Latest 100 reports. Contact details are shown only when supplied
                by the reporter.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadReports()}
              className="rounded-lg border border-[var(--color-hairline)] px-3 py-2 text-sm font-semibold disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
          {busy && !reportsLoaded && (
            <p role="status" className="mt-5 text-sm text-[var(--color-muted)]">
              Loading reports…
            </p>
          )}
          {reportsLoaded && reports.length === 0 && (
            <p className="mt-5 text-sm text-[var(--color-muted)]">
              No reports found.
            </p>
          )}
          <div className="mt-5 space-y-3">
            {reports.map((report) => (
              <article
                key={report.id}
                className="rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
                    {CATEGORY_LABELS[report.category]} · Ref{" "}
                    {report.id.replace(/-/g, "").slice(0, 12).toUpperCase()}
                  </span>
                  <time
                    className="text-xs text-[var(--color-muted)]"
                    dateTime={new Date(report.createdAt).toISOString()}
                  >
                    {new Date(report.createdAt).toLocaleString()}
                  </time>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-6">
                  {report.description}
                </p>
                {report.email && (
                  <p className="mt-2 break-all text-xs text-[var(--color-muted)]">
                    Reply email: {report.email}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    Status
                    <select
                      aria-label={`Status for report ${report.id}`}
                      value={report.status}
                      disabled={busy}
                      onChange={(event) =>
                        void changeStatus(
                          report,
                          event.target.value as SupportReportRecord["status"],
                        )
                      }
                      className="rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] px-2 py-2 text-xs"
                    >
                      {Object.entries(STATUS_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void deleteReport(report)}
                    className="text-xs font-semibold text-[var(--color-crimson-ink)] underline underline-offset-4 disabled:opacity-50"
                  >
                    Delete report
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {section === "testing" && (
        <section className="mt-8 space-y-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">
              Feature testing
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-[var(--color-muted)]">
              These entry points are available only in your authenticated
              administrator session. They do not change the public feature
              flags. Existing ownership, validation, rate limits, privacy
              controls, and production schema requirements still apply.
            </p>
          </div>
          <article className="rounded-2xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-5">
            <h3 className="font-display text-xl font-semibold">
              Creator Space
            </h3>
            <p className="mt-2 text-sm leading-6 text-[var(--color-muted)]">
              Open the Creator Space flow. Google Drive testing is available
              inside its backup area when the environment is configured.
            </p>
            <button
              type="button"
              onClick={onOpenCreatorSpace}
              className="mt-4 rounded-lg bg-[var(--color-cobalt)] px-4 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)]"
            >
              Open Creator Space
            </button>
          </article>
        </section>
      )}

      <footer className="mt-10 border-t border-[var(--color-hairline)] pt-5 text-sm text-[var(--color-muted)]">
        <a
          href="/"
          className="font-semibold text-[var(--color-cobalt)] underline underline-offset-4"
        >
          Return to public FriendCheck
        </a>
      </footer>
    </main>
  );
}
