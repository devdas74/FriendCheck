import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          theme?: "light" | "dark" | "auto";
          callback?: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
        },
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

export type TurnstileWidgetAction =
  | "create_quiz"
  | "submit_attempt"
  | "recovery_unlock"
  | "restore_quiz"
  | "create_creator_space"
  | "creator_space_recover"
  | "support_report";

interface TurnstileWidgetProps {
  action: TurnstileWidgetAction;
  resetKey?: number;
  onToken: (token: string) => void;
}

const TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => {
          scriptPromise = null;
          reject(new Error("Could not load verification widget."));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => {
        scriptPromise = null;
        reject(new Error("Could not load verification widget."));
      },
      { once: true },
    );
    document.head.appendChild(script);
  });

  return scriptPromise;
}

export function isTurnstileConfigured(): boolean {
  const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
  return typeof siteKey === "string" && siteKey.trim().length > 0;
}

/**
 * Explicit Cloudflare Turnstile widget.
 * Renders nothing and makes zero external requests when VITE_TURNSTILE_SITE_KEY
 * is not configured (e.g. local development without live Turnstile keys).
 */
export function TurnstileWidget({
  action,
  resetKey = 0,
  onToken,
}: TurnstileWidgetProps) {
  const siteKey =
    typeof import.meta.env.VITE_TURNSTILE_SITE_KEY === "string"
      ? import.meta.env.VITE_TURNSTILE_SITE_KEY.trim()
      : "";
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;

    setLoadFailed(false);
    onTokenRef.current("");

    loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme: "auto",
          callback: (token) => {
            if (!cancelled) onTokenRef.current(token);
          },
          "expired-callback": () => {
            if (!cancelled) onTokenRef.current("");
          },
          "error-callback": () => {
            if (!cancelled) {
              onTokenRef.current("");
              setLoadFailed(true);
            }
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          onTokenRef.current("");
          setLoadFailed(true);
        }
      });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (!siteKey || resetKey === 0) return;
    onTokenRef.current("");
    if (widgetIdRef.current && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
    }
  }, [siteKey, resetKey]);

  if (!siteKey) return null;

  return (
    <div className="space-y-1.5">
      <div ref={containerRef} />
      {loadFailed && (
        <p className="text-xs font-medium text-[var(--color-crimson-ink)]">
          Verification check could not load. Check your connection and try
          again.
        </p>
      )}
    </div>
  );
}
