import { SITE_ORIGIN } from "./seo.ts";

export const INDEXNOW_KEY = "b0030138-e340-4767-8b5f-b266f9884207";
export const INDEXNOW_KEY_LOCATION = `${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`;
const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

export function buildIndexNowPayload(urls: string[]) {
  const uniqueUrls = [...new Set(urls)];
  for (const value of uniqueUrls) {
    const parsed = new URL(value);
    if (parsed.origin !== SITE_ORIGIN || parsed.protocol !== "https:") {
      throw new Error("IndexNow URLs must belong to the canonical FriendCheck host.");
    }
  }

  return {
    host: new URL(SITE_ORIGIN).host,
    key: INDEXNOW_KEY,
    keyLocation: INDEXNOW_KEY_LOCATION,
    urlList: uniqueUrls,
  };
}

/**
 * Best-effort notification. Search-engine outages must never fail a quiz action.
 * Runtime notifications are sent only by the deployed production service; local
 * development and automated tests must not submit URLs for an unpublished build.
 */
export async function submitIndexNowUrls(urls: string[]): Promise<void> {
  if (process.env["NODE_ENV"] !== "production" || urls.length === 0) return;

  try {
    const payload = buildIndexNowPayload(urls);
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.status === 200 || response.status === 202) {
      console.info(`IndexNow accepted ${payload.urlList.length} FriendCheck URL notification(s) (HTTP ${response.status}).`);
      return;
    }

    console.warn(`IndexNow notification was not accepted (HTTP ${response.status}).`);
  } catch (error) {
    console.warn("IndexNow notification failed; the sitemap remains available for discovery.", error);
  }
}

export function buildCanonicalQuizUrl(slug: string): string {
  return new URL(`/quizzes/${encodeURIComponent(slug)}/`, SITE_ORIGIN).toString();
}
