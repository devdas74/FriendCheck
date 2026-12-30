import type { Quiz } from "../types";

export function buildShareUrl(quiz: Quiz): string {
  if (
    quiz.source === "backend" &&
    quiz.slug &&
    quiz.isPublic &&
    !quiz.isClosed
  ) {
    return (
      window.location.origin + "/quizzes/" + encodeURIComponent(quiz.slug) + "/"
    );
  }
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const identifier = quiz.slug ?? quiz.id;
  return `${baseUrl}?quiz=${encodeURIComponent(identifier)}`;
}

export function buildManageUrl(quiz: Quiz): string {
  const url = new URL(buildShareUrl(quiz));
  url.searchParams.set("manage", "1");
  return url.toString();
}

export function getQuizSlugFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const querySlug = params.get("quiz");
    if (querySlug) return querySlug;
    const match = window.location.pathname.match(
      /^\/quizzes\/([A-Za-z0-9_-]{4,64})\/?$/,
    );
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

export function getManageFlagFromUrl(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("manage") === "1";
  } catch {
    return false;
  }
}

/**
 * Extracts a quiz slug from either a full FriendCheck URL (?quiz=...) or a raw slug/ID.
 */
export function extractQuizSlug(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.includes("://") || trimmed.includes("?quiz=")) {
      const candidate = trimmed.includes("://")
        ? new URL(trimmed)
        : new URL(
            trimmed.startsWith("?")
              ? `https://example.com/${trimmed}`
              : `https://example.com/?${trimmed}`,
          );
      const slug = candidate.searchParams.get("quiz")?.trim();
      if (slug && /^[A-Za-z0-9_-]{4,64}$/.test(slug)) {
        return slug;
      }
      return null;
    }
  } catch {
    return null;
  }

  return /^[A-Za-z0-9_-]{4,64}$/.test(trimmed) ? trimmed : null;
}

export function buildChallengeMessage(
  quizTitle: string,
  score: number,
  total: number,
  percentage: number,
  url: string,
): string {
  return `I scored ${score}/${total} (${percentage}%) on "${quizTitle}" on FriendCheck. Can you beat me? ${url}`;
}

export function buildWhatsAppShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function formatRelativeDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}
