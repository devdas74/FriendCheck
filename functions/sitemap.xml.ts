import {
  STATIC_SEO_PATHS,
  buildSitemapXml,
  resolveSiteOrigin,
} from "../src/shared/seo.ts";
import type { Env } from "../src/worker/env.ts";
import { applySecurityHeaders } from "../src/worker/http.ts";
import { listIndexablePublicQuizzes } from "../src/worker/quizService.ts";
import { enforceReadRateLimit } from "../src/worker/rateLimit.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const limited = enforceReadRateLimit(context.request);
  if (limited) return limited;

  try {
    const origin = resolveSiteOrigin(context.env.SITE_ORIGIN);
    const quizzes = await listIndexablePublicQuizzes(context.env.DB);
    const entries = [
      ...STATIC_SEO_PATHS.map((path) => ({ path })),
      ...quizzes.map((quiz) => ({
        path: `/quizzes/${encodeURIComponent(quiz.slug)}/`,
        lastModified: quiz.updatedAt,
      })),
    ];
    const xml = buildSitemapXml(entries, origin);
    const headers = new Headers({
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    });
    applySecurityHeaders(headers);
    return new Response(xml, { status: 200, headers });
  } catch (error) {
    console.error("Failed to generate sitemap.xml:", error);
    const headers = new Headers({
      "Content-Type": "text/plain; charset=utf-8",
    });
    applySecurityHeaders(headers, { noStore: true });
    return new Response("Sitemap temporarily unavailable.", {
      status: 500,
      headers,
    });
  }
};
