export const SITE_ORIGIN = "https://friendcheck.ai.studio";

export interface SeoQuiz {
  slug: string;
  title: string;
  description: string;
  category: string;
  creatorName: string;
  isClosed: boolean;
  updatedAt: string;
}

export interface SitemapEntry {
  path: string;
  lastModified?: string;
}

export const STATIC_SEO_PATHS = [
  "/",
  "/guides/best-friend-quiz/",
  "/guides/friendship-quizzes/",
  "/guides/group-quiz/",
] as const;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character] ?? character;
  });
}

function escapeXml(value: string): string {
  return escapeHtml(value);
}

function safeJson(value: unknown): string {
  return (JSON.stringify(value) ?? "null").replace(/</g, "\\u003c");
}

export function buildSitemapXml(entries: SitemapEntry[]): string {
  const urls = entries
    .map(({ path, lastModified }) => {
      const loc = new URL(path, SITE_ORIGIN).toString();
      const lastmod = lastModified
        ? `<lastmod>${escapeXml(new Date(lastModified).toISOString().slice(0, 10))}</lastmod>`
        : "";
      return `  <url><loc>${escapeXml(loc)}</loc>${lastmod}</url>`;
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    "</urlset>",
    "",
  ].join("\n");
}

function replaceMeta(
  html: string,
  selector: RegExp,
  replacement: string,
): string {
  return selector.test(html) ? html.replace(selector, replacement) : html;
}

export function renderQuizSeoHtml(
  template: string,
  quiz: SeoQuiz,
  forceNoIndex = false,
): string {
  const canonicalUrl = new URL(
    `/quizzes/${encodeURIComponent(quiz.slug)}/`,
    SITE_ORIGIN,
  ).toString();
  const title = `${quiz.title} | FriendCheck`;
  const description = [
    quiz.description.trim(),
    `Take this ${quiz.category.toLowerCase()} quiz on FriendCheck and see who knows the creator best.`,
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 300);
  const imageUrl = new URL("/friendcheck-social.png", SITE_ORIGIN).toString();

  let html = template.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeHtml(title)}</title>`,
  );
  html = replaceMeta(
    html,
    /<meta\s+name="description"[^>]*\/?\s*>/i,
    `<meta name="description" content="${escapeHtml(description)}" />`,
  );

  const metaValues: Array<[RegExp, string]> = [
    [
      /property="og:type"\s+content="[^"]*"/i,
      'property="og:type" content="website"',
    ],
    [
      /property="og:url"\s+content="[^"]*"/i,
      `property="og:url" content="${canonicalUrl}"`,
    ],
    [
      /property="og:site_name"\s+content="[^"]*"/i,
      'property="og:site_name" content="FriendCheck"',
    ],
    [
      /property="og:title"\s+content="[^"]*"/i,
      `property="og:title" content="${escapeHtml(title)}"`,
    ],
    [
      /property="og:description"\s+content="[^"]*"/i,
      `property="og:description" content="${escapeHtml(description)}"`,
    ],
    [
      /property="og:image"\s+content="[^"]*"/i,
      `property="og:image" content="${imageUrl}"`,
    ],
    [
      /name="twitter:title"\s+content="[^"]*"/i,
      `name="twitter:title" content="${escapeHtml(title)}"`,
    ],
    [
      /name="twitter:description"\s+content="[^"]*"/i,
      `name="twitter:description" content="${escapeHtml(description)}"`,
    ],
    [
      /name="twitter:image"\s+content="[^"]*"/i,
      `name="twitter:image" content="${imageUrl}"`,
    ],
  ];
  for (const [pattern, replacement] of metaValues) {
    html = html.replace(pattern, replacement);
  }

  const canonicalTag = `<link rel="canonical" href="${canonicalUrl}" />`;
  html = html.replace(/<link\s+rel="canonical"[^>]*\/?\s*>/i, canonicalTag);

  if (quiz.isClosed || forceNoIndex) {
    html = html.replace(
      /<\/head>/i,
      '<meta name="robots" content="noindex, follow" />\n  </head>',
    );
  }

  const structuredData = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description,
    url: canonicalUrl,
    isPartOf: {
      "@type": "WebSite",
      name: "FriendCheck",
      url: SITE_ORIGIN,
    },
  };
  html = html.replace(
    /<\/head>/i,
    `<script type="application/ld+json">${safeJson(structuredData)}</script>\n  </head>`,
  );

  const fallback = `<main class="seo-fallback"><h1>${escapeHtml(quiz.title)}</h1><p>${escapeHtml(description)}</p><p>Created by ${escapeHtml(quiz.creatorName)} · ${escapeHtml(quiz.category)}</p><p><a href="/?quiz=${encodeURIComponent(quiz.slug)}">Take this quiz on FriendCheck</a></p></main>`;
  html = html.replace(
    '<div id="root"></div>',
    `<div id="root">${fallback}</div>`,
  );
  return html;
}

export function renderNoIndexHtml(template: string): string {
  return template.replace(
    /<\/head>/i,
    '<meta name="robots" content="noindex, nofollow" />\n  </head>',
  );
}
