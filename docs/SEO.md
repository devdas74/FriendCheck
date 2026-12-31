# FriendCheck SEO implementation

## Canonical public URLs

- Homepage: `https://friendcheck.ai.studio/`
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
- Legacy query-string links are preserved. If the slug is private, deleted, invalid or unavailable as a public quiz, the response carries `noindex, nofollow` and does not include the quiz title.
- Closed public quizzes remain accessible through their existing public link, but their HTML is marked `noindex, follow` and they are excluded from the sitemap.
- Creator management URLs (`manage=1`) are marked `noindex, follow` even when the underlying quiz is public.

## Page metadata and structured data

- Homepage canonical URL and `WebSite`, `Organization`, and `SoftwareApplication` JSON-LD.
- Curated guides have unique titles, descriptions, canonical URLs, Open Graph/Twitter metadata, useful page content and `WebPage` structured data.
- Public quiz pages receive unique title, description, canonical URL, Open Graph/Twitter metadata and `WebPage` structured data.
- No ratings, reviews or unsupported popularity claims are marked up.
- The existing 1200×630 FriendCheck social image is reused for quiz previews; per-quiz image generation is not part of this stage.

## Verification

The manual Backend Verification workflow checks:

- TypeScript and production build.
- Homepage canonical/structured data and static guide/robots assets in the build.
- Social preview assets.
- Integration coverage for sitemap inclusion, clean public quiz pages, canonical metadata, and private quiz exclusion/noindex.
- SEO helper unit tests for XML output, HTML escaping, JSON-LD output and closed/private noindex handling.

## Operational follow-up

After the Development build passes and is reviewed in Google AI Studio, refresh and deliberately publish it using the existing manual release process. Then submit `https://friendcheck.ai.studio/sitemap.xml` in the already-registered Google Search Console and Bing Webmaster Tools properties. GitHub commits and verification do not publish the website.

## IndexNow

- The public key file is `/b0030138-e340-4767-8b5f-b266f9884207.txt`; its UTF-8 contents must exactly match its filename without an extra value or markup.
- The server sends best-effort notifications to the IndexNow global endpoint after a public quiz is created, updated, unpublished/closed, or deleted. Only a quiz that was public before the change or is public afterwards is eligible for notification. Private quizzes are never submitted.
- Notifications run only when `NODE_ENV=production`. Local development and automated tests do not send external requests. A search-engine outage does not fail a creator action.
- The canonical URL host is fixed to `https://friendcheck.ai.studio`; payload validation rejects URLs on other hosts or non-HTTPS URLs.
- To submit existing public URLs after the key file and current sitemap are live, manually run the **IndexNow Submission** workflow on `Development` and set `submit_existing_urls` to true. It first verifies the deployed key file against the repository key, reads the live sitemap, and submits batches of at most 10,000 URLs.
- HTTP 200 or 202 means IndexNow accepted the notification. It does not guarantee crawling or indexing. The sitemap remains the discovery fallback.
- IndexNow does not submit to Google; continue using Google Search Console and the sitemap there.

Additional editorial pages, per-quiz custom social artwork and more structured-data types remain separate SEO work.
