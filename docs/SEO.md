# FriendCheck SEO implementation

## Canonical public URLs

- Homepage: `https://friendcheck.devdas74.com/`
- Public quiz pages: `/quizzes/{slug}/`
- Curated guides:
  - `/guides/best-friend-quiz/`
  - `/guides/friendship-quizzes/`
  - `/guides/group-quiz/`

Public quiz share links use the clean quiz URL when the quiz is explicitly public and open. Existing `/?quiz={slug}` links remain supported. Starter quizzes continue to use their existing query-string links.

## Crawl policy and privacy

- `/robots.txt` allows public pages, disallows API endpoints, and points crawlers to `/sitemap.xml`.
- The sitemap includes the homepage, the three curated guides, and only explicitly public, open, non-deleted quizzes.
- The sitemap query is not the same as private-by-link retrieval. It filters `is_public = true`, `is_closed = false`, and `deleted_at IS NULL`.
- A public quiz's SEO page reads only title, description, category, creator name, closed state and update time. It never selects question content, answer keys, participant records, recovery-code hashes or creator sessions.
- A private, deleted or non-public quiz has no clean SEO page and is excluded from the sitemap.
- Legacy query-string links (`/?quiz={slug}`) remain supported client-side. To protect the Workers Free 100k/day request quota, `/` bypasses Pages Functions via `public/_routes.json`; raw crawlers receive the static homepage HTML (never private quiz data), while `src/App.tsx` injects `<meta name="robots" content="noindex, nofollow">` client-side when `?quiz=` is present.
- Closed public quizzes remain accessible through their existing public link, but their HTML is marked `noindex, follow` and they are excluded from the sitemap.
- Creator management URLs (`manage=1`) are marked `noindex, follow` even when the underlying quiz is public.

## Page metadata and structured data

- Homepage canonical URL and `WebSite`, `Organization`, and `SoftwareApplication` JSON-LD.
- Curated guides have unique titles, descriptions, canonical URLs, Open Graph/Twitter metadata, useful page content and `WebPage` structured data.
- Public quiz pages receive unique title, description, canonical URL, Open Graph/Twitter metadata and `WebPage` structured data.
- No ratings, reviews or unsupported popularity claims are marked up.
- The existing 1200×630 FriendCheck social image is reused for quiz previews; per-quiz image generation is not part of this stage.

## Verification

The build script (`npm run build` -> `scripts/verify-pages-output.ts`) and manual Backend Verification workflow check:

- TypeScript (client and Worker) and production build.
- `dist/_routes.json`, `dist/_headers`, verification files (`google41c4af822451fe97.html`, `b0030138-e340-4767-8b5f-b266f9884207.txt`), homepage canonical/structured data, static guides, `robots.txt`, and 1200×630 PNG social preview.
- Integration coverage for sitemap inclusion, clean public quiz pages, canonical metadata, closed `noindex, follow`, and private quiz `404`.
- SEO helper unit tests for XML output, HTML escaping, JSON-LD output, and closed/private noindex handling.

## Operational follow-up

Configure `SITE_ORIGIN` in `wrangler.toml` (`http://localhost:5173` in local dev, `https://friendcheck.devdas74.com` in preview/production and default fallback once the custom domain is approved and attached). After manual production deployment and HTTPS verification, submit `{SITE_ORIGIN}/sitemap.xml` in Google Search Console and Bing Webmaster Tools.

## IndexNow

- The public key file is `/b0030138-e340-4767-8b5f-b266f9884207.txt`; its UTF-8 contents must exactly match its filename without extra markup.
- Pages Functions send best-effort notifications via `context.waitUntil(...)` after a public quiz is created, updated, unpublished/closed, or deleted. Private quizzes are never submitted.
- Notifications run only when `env.ENVIRONMENT === "production"`. Local development and automated tests do not send external requests.
- `buildIndexNowPayload` validates URLs strictly against the configured `SITE_ORIGIN` HTTPS host.
- To submit existing public URLs after deployment, manually run **IndexNow Submission** (`.github/workflows/indexnow-submission.yml`) with the matching `site_origin` and `submit_existing_urls: true`.
- HTTP 200 or 202 confirms receipt, not indexing. IndexNow does not submit to Google.
