import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSitemapXml,
  DEFAULT_SITE_ORIGIN,
  renderNoIndexHtml,
  renderQuizSeoHtml,
  resolveSiteOrigin,
  SITE_ORIGIN,
} from "../src/shared/seo.ts";
import {
  buildManageUrl,
  buildShareUrl,
  getQuizSlugFromUrl,
} from "../src/utils/share.ts";

const template = `<!doctype html>
<html lang="en"><head>
<title>FriendCheck — Social Quiz Website</title>
<meta name="description" content="Homepage description" />
<meta property="og:type" content="website" />
<meta property="og:url" content="https://friendcheck.devdas74.com/" />
<meta property="og:site_name" content="FriendCheck" />
<meta property="og:title" content="Homepage title" />
<meta property="og:description" content="Homepage social description" />
<meta property="og:image" content="https://friendcheck.devdas74.com/friendcheck-social.png" />
<meta name="twitter:title" content="Homepage title" />
<meta name="twitter:description" content="Homepage social description" />
<meta name="twitter:image" content="https://friendcheck.devdas74.com/friendcheck-social.png" />
<link rel="canonical" href="https://friendcheck.devdas74.com/" />
</head><body><div id="root"></div></body></html>`;

const quiz = {
  slug: "best-friend-1234",
  title: 'A <script>alert("x")</script> quiz',
  description: "A friendly challenge & memory test.",
  category: "Friendship",
  creatorName: "Test Creator",
  isClosed: false,
  updatedAt: "2026-12-30T10:00:00.000Z",
};

test("sitemap emits absolute canonical URLs and escaped XML", () => {
  const xml = buildSitemapXml([
    { path: "/" },
    { path: "/?q=one&mode=two" },
    { path: "/quizzes/a-b-cd/", lastModified: "2026-12-30T10:00:00.000Z" },
  ]);
  assert.match(xml, /<loc>https:\/\/friendcheck\.devdas74\.com\/<\/loc>/);
  assert.match(xml, /<lastmod>2026-12-30<\/lastmod>/);
  assert.ok(xml.includes("?q=one&amp;mode=two"));
  assert.match(
    xml,
    /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/,
  );
  assert.equal(xml.includes("friendcheck.ai.studio"), false);
});

test("public quiz HTML receives unique escaped metadata and canonical URL", () => {
  const html = renderQuizSeoHtml(template, quiz);
  assert.match(
    html,
    /<title>A &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; quiz \| FriendCheck<\/title>/,
  );
  assert.match(
    html,
    /property="og:url" content="https:\/\/friendcheck\.devdas74\.com\/quizzes\/best-friend-1234\//,
  );
  assert.match(
    html,
    /rel="canonical" href="https:\/\/friendcheck\.devdas74\.com\/quizzes\/best-friend-1234\//,
  );
  assert.equal(html.includes("friendcheck.ai.studio"), false);
  assert.match(
    html,
    /<h1>A &lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; quiz<\/h1>/,
  );
  assert.doesNotMatch(html, /<main class="seo-fallback"><h1>A <script>/);
  assert.match(html, /"@type":"WebPage"/);
  assert.equal(html.includes("correctOptionIndex"), false);
});

test("closed public quizzes are marked noindex", () => {
  const html = renderQuizSeoHtml(template, { ...quiz, isClosed: true });
  assert.match(html, /name="robots" content="noindex, follow"/);
});

test("creator manage URLs are noindex even when the quiz is public", () => {
  const html = renderQuizSeoHtml(template, quiz, true);
  assert.match(html, /name="robots" content="noindex, follow"/);
});

test("private legacy links can be served with noindex directives", () => {
  const html = renderNoIndexHtml(template);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
});

test("site origin defaults to the canonical production domain and supports explicit local origin", () => {
  assert.equal(DEFAULT_SITE_ORIGIN, "https://friendcheck.devdas74.com");
  assert.equal(SITE_ORIGIN, "https://friendcheck.devdas74.com");
  assert.equal(resolveSiteOrigin(), "https://friendcheck.devdas74.com");
  assert.equal(resolveSiteOrigin(""), "https://friendcheck.devdas74.com");
  assert.equal(
    resolveSiteOrigin("not-a-url"),
    "https://friendcheck.devdas74.com",
  );
  assert.equal(
    resolveSiteOrigin("http://localhost:5173"),
    "http://localhost:5173",
  );
  assert.equal(
    buildSitemapXml([{ path: "/" }], "http://localhost:5173").includes(
      "<loc>http://localhost:5173/</loc>",
    ),
    true,
  );
});

test("public backend quizzes share canonical routes and creator links preserve manage mode", () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        origin: "https://friendcheck.devdas74.com",
        pathname: "/",
        search: "",
      },
    },
  });

  try {
    const shareableQuiz = {
      id: "quiz-id",
      slug: "best-friend-1234",
      title: "Best Friend Quiz",
      description: "A quiz",
      category: "Friendship" as const,
      creatorName: "Creator",
      createdAt: "2026-12-30T10:00:00.000Z",
      questions: [],
      source: "backend" as const,
      isPublic: true,
      isClosed: false,
    };
    const shareUrl = buildShareUrl(shareableQuiz);
    assert.equal(
      shareUrl,
      "https://friendcheck.devdas74.com/quizzes/best-friend-1234/",
    );
    assert.equal(
      new URL(buildManageUrl(shareableQuiz)).searchParams.get("manage"),
      "1",
    );
    assert.equal(getQuizSlugFromUrl(), null);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          origin: "https://friendcheck.devdas74.com",
          pathname: "/quizzes/best-friend-1234/",
          search: "",
        },
      },
    });
    assert.equal(getQuizSlugFromUrl(), "best-friend-1234");
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalThis, "window", previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
  }
});
