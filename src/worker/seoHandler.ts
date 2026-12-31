import { renderQuizSeoHtml, resolveSiteOrigin } from "../shared/seo.ts";
import { slugParamSchema } from "../shared/validation.ts";
import type { Env } from "./env.ts";
import { applySecurityHeaders } from "./http.ts";
import { getPublicQuizSeoMetadata } from "./quizService.ts";
import { enforceReadRateLimit } from "./rateLimit.ts";

/**
 * Shared dynamic SEO HTML handler for /quizzes/:slug and /quizzes/:slug/.
 * Fetches the built SPA shell from static assets and injects public-only
 * metadata. Private, deleted, or unknown quizzes always return plain 404.
 */
export async function handlePublicQuizSeoRequest(
  context: EventContext<Env, string, unknown>,
): Promise<Response> {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  const raw = Array.isArray(context.params["slug"])
    ? context.params["slug"][0]
    : context.params["slug"];
  const slugParsed = slugParamSchema.safeParse(raw);
  if (!slugParsed.success) {
    const headers = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
      "X-Robots-Tag": "noindex, nofollow",
    });
    applySecurityHeaders(headers, { noStore: true });
    return new Response("Quiz not found.", { status: 404, headers });
  }

  try {
    const quiz = await getPublicQuizSeoMetadata(
      context.env.DB,
      slugParsed.data,
    );
    if (!quiz) {
      const headers = new Headers({
        "Content-Type": "text/plain; charset=utf-8",
        "X-Robots-Tag": "noindex, nofollow",
      });
      applySecurityHeaders(headers, { noStore: true });
      return new Response("Quiz not found.", { status: 404, headers });
    }

    const url = new URL(context.request.url);
    const forceNoIndex = url.searchParams.get("manage") === "1";
    const assetResponse = await context.env.ASSETS.fetch(
      new Request(new URL("/index.html", url.origin), { method: "GET" }),
    );
    if (!assetResponse.ok) {
      const headers = new Headers({
        "Content-Type": "text/plain; charset=utf-8",
      });
      applySecurityHeaders(headers, { noStore: true });
      return new Response("Unable to load quiz page.", {
        status: 500,
        headers,
      });
    }

    const template = await assetResponse.text();
    const origin = resolveSiteOrigin(context.env.SITE_ORIGIN);
    const html = renderQuizSeoHtml(template, quiz, forceNoIndex, origin);
    const headers = new Headers({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control":
        quiz.isClosed || forceNoIndex
          ? "private, no-store"
          : "public, max-age=300",
    });
    if (quiz.isClosed || forceNoIndex) {
      headers.set("X-Robots-Tag", "noindex, follow");
    }
    applySecurityHeaders(headers, { isHtml: true });
    return new Response(html, { status: 200, headers });
  } catch (error) {
    console.error("Failed to render public quiz SEO page:", error);
    const headers = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
    });
    applySecurityHeaders(headers, { noStore: true });
    return new Response("Unable to load quiz page right now.", {
      status: 500,
      headers,
    });
  }
}
