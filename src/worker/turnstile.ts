import type { Env } from "./env.ts";
import { AppHttpError, getTrustedClientIp } from "./http.ts";

const DEFAULT_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type TurnstileAction =
  | "create_quiz"
  | "submit_attempt"
  | "recovery_unlock"
  | "restore_quiz"
  | "create_creator_space"
  | "creator_space_recover"
  | "support_report";

interface SiteverifyResponse {
  success?: boolean;
  "error-codes"?: string[];
  action?: string;
  hostname?: string;
}

export function isTurnstileEnforced(env: Env): boolean {
  if (env.TURNSTILE_SECRET_KEY?.trim()) return true;
  if (env.TURNSTILE_REQUIRED?.trim().toLowerCase() === "true") return true;
  const environment = env.ENVIRONMENT?.trim().toLowerCase();
  if (environment === "production" || environment === "preview") return true;
  return false;
}

function parseAllowedHostnames(raw?: string): Set<string> | null {
  if (!raw?.trim()) return null;
  const entries = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (entries.length === 0) return null;
  // Disallow wildcard patterns; Turnstile hostnames must be explicitly enumerated.
  if (entries.some((entry) => entry.includes("*"))) {
    return null;
  }
  return new Set(entries);
}

/**
 * Server-side Cloudflare Turnstile verification via Siteverify.
 * Fails closed when TURNSTILE_REQUIRED=true, ENVIRONMENT is preview/production,
 * or TURNSTILE_SECRET_KEY is configured.
 */
export async function verifyTurnstileToken(
  env: Env,
  request: Request,
  token: string | undefined,
  expectedAction: TurnstileAction,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();

  if (!secret) {
    if (isTurnstileEnforced(env)) {
      console.error(
        "Turnstile enforcement enabled but TURNSTILE_SECRET_KEY is missing.",
      );
      throw new AppHttpError(
        503,
        "Verification protection is temporarily unavailable. Please try again later.",
      );
    }
    return;
  }

  const allowedHostnames = parseAllowedHostnames(
    env.ALLOWED_TURNSTILE_HOSTNAMES,
  );
  if (!allowedHostnames) {
    console.error(
      "Turnstile enforcement requires an explicit, non-wildcard ALLOWED_TURNSTILE_HOSTNAMES allowlist.",
    );
    throw new AppHttpError(
      503,
      "Verification protection is temporarily unavailable. Please try again later.",
    );
  }

  const trimmedToken = token?.trim();
  if (!trimmedToken) {
    throw new AppHttpError(
      400,
      "Please complete the verification check before continuing.",
    );
  }

  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", trimmedToken);
  const ip = getTrustedClientIp(request);
  if (ip && ip !== "local-dev" && ip !== "unknown") {
    form.set("remoteip", ip);
  }

  const verifyUrl = env.TURNSTILE_VERIFY_URL?.trim() || DEFAULT_SITEVERIFY_URL;
  let data: SiteverifyResponse;

  try {
    const response = await fetchImpl(verifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      throw new Error(`Siteverify HTTP ${response.status}`);
    }
    data = (await response.json()) as SiteverifyResponse;
  } catch (error) {
    console.error("Turnstile Siteverify request failed:", error);
    throw new AppHttpError(
      503,
      "Verification service is temporarily unavailable. Please try again shortly.",
    );
  }

  if (data.success !== true) {
    throw new AppHttpError(
      403,
      "Verification check failed. Please refresh the check and try again.",
    );
  }

  // Compare raw Siteverify action directly with expectedAction (no trimming or normalization).
  if (typeof data.action !== "string" || data.action !== expectedAction) {
    throw new AppHttpError(
      403,
      "Verification check did not match this action. Please try again.",
    );
  }

  const hostname =
    typeof data.hostname === "string" ? data.hostname.trim().toLowerCase() : "";
  if (!hostname || !allowedHostnames.has(hostname)) {
    throw new AppHttpError(
      403,
      "Verification check came from an unexpected domain.",
    );
  }
}
