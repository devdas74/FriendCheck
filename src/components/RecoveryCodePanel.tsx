import { useState } from "react";
import { Check, Copy, Link2, ShieldAlert } from "lucide-react";
import type { Quiz } from "../types";

interface RecoveryCodePanelProps {
  quiz: Quiz;
  shareUrl: string;
  recoveryCode: string;
  onDone: (action: "play" | "library") => void;
}

export function RecoveryCodePanel({
  quiz,
  shareUrl,
  recoveryCode,
  onDone,
}: RecoveryCodePanelProps) {
  const [savedChecked, setSavedChecked] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const copyText = (text: string, onSuccess: () => void) => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(onSuccess)
        .catch(() => {});
    }
  };

  return (
    <div className="mx-auto max-w-2xl pb-16 pt-6 sm:pt-10">
      <section className="animate-rise rounded-xl border border-[var(--color-hairline)] bg-[var(--color-surface)] p-6 sm:p-8">
        <p className="text-xs font-semibold text-[var(--color-emerald-ink)]">
          Quiz published
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-[var(--color-ink)]">
          Save your creator recovery code
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--color-muted)]">
          <strong>{quiz.title}</strong> is live. Your recovery code is shown{" "}
          <strong>only once</strong> — we store only a secure hash and cannot
          recover or re-display it later.
        </p>

        <div className="mt-6 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium text-[var(--color-muted)]">
                Private recovery code
              </p>
              <p
                data-testid="recovery-code-value"
                className="mt-1 font-mono text-xl font-bold tracking-wider text-[var(--color-ink)] tabular-nums"
              >
                {recoveryCode}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(recoveryCode, () => {
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1800);
                })
              }
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0"
            >
              {copiedCode ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-[var(--color-emerald-ink)]"
                    aria-hidden="true"
                  />
                  Code copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy code
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-paper)] p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium text-[var(--color-muted)]">
                Shareable friend link (contains no answers)
              </p>
              <p className="mt-1 truncate text-sm font-medium text-[var(--color-cobalt)]">
                {shareUrl}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                copyText(shareUrl, () => {
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1800);
                })
              }
              className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2 text-xs font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] whitespace-nowrap shrink-0"
            >
              {copiedLink ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-[var(--color-emerald-ink)]"
                    aria-hidden="true"
                  />
                  Link copied
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Copy link
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-5 flex items-start gap-2.5 text-xs leading-relaxed text-[var(--color-muted)]">
          <ShieldAlert
            className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-ink)]"
            aria-hidden="true"
          />
          <span>
            Questions and answer keys lock automatically as soon as the first
            friend submits answers. Presentation details (title, description,
            category) stay editable with this code.
          </span>
        </div>

        <label className="mt-6 flex cursor-pointer items-center gap-2.5 text-sm font-medium text-[var(--color-ink)]">
          <input
            type="checkbox"
            checked={savedChecked}
            onChange={(e) => setSavedChecked(e.target.checked)}
            className="h-4 w-4 accent-[var(--color-cobalt)]"
          />
          I have saved my recovery code in a safe place.
        </label>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-[var(--color-hairline)] pt-5">
          <button
            type="button"
            disabled={!savedChecked}
            onClick={() => onDone("library")}
            className="cursor-pointer rounded-lg border border-[var(--color-hairline)] bg-[var(--color-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--color-ink)] transition-colors hover:border-[var(--color-hover-border)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Open Dashboard
          </button>
          <button
            type="button"
            disabled={!savedChecked}
            onClick={() => onDone("play")}
            className="cursor-pointer rounded-lg bg-[var(--color-cobalt)] px-5 py-2.5 text-sm font-semibold text-[var(--color-on-cobalt)] transition-colors hover:bg-[var(--color-cobalt-hover)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Open Quiz Link
          </button>
        </div>
      </section>
    </div>
  );
}
