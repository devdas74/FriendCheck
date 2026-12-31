import { DEFAULT_SITE_ORIGIN, resolveSiteOrigin } from "./seo.ts";

export const INDEXNOW_KEY = "b0030138-e340-4767-8b5f-b266f9884207";
export const INDEXNOW_KEY_LOCATION = `${DEFAULT_SITE_ORIGIN}/${INDEXNOW_KEY}.txt`;
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

export function getIndexNowKeyLocation(
  siteOrigin = DEFAULT_SITE_ORIGIN,
): string {
  return `${resolveSiteOrigin(siteOrigin)}/${INDEXNOW_KEY}.txt`;
}

export function buildIndexNowPayload(
  urls: string[],
  siteOrigin = DEFAULT_SITE_ORIGIN,
) {
  const origin = resolveSiteOrigin(siteOrigin);
  const uniqueUrls = [...new Set(urls)];
  for (const value of uniqueUrls) {
    const parsed = new URL(value);
    if (parsed.origin !== origin || parsed.protocol !== "https:") {
      throw new Error(
        "IndexNow URLs must belong to the canonical FriendCheck host.",
      );
    }
  }

  return {
    host: new URL(origin).host,
    key: INDEXNOW_KEY,
    keyLocation: getIndexNowKeyLocation(origin),
    urlList: uniqueUrls,
  };
}

export function buildCanonicalQuizUrl(
  slug: string,
  siteOrigin = DEFAULT_SITE_ORIGIN,
): string {
  return new URL(
    `/quizzes/${encodeURIComponent(slug)}/`,
    resolveSiteOrigin(siteOrigin),
  ).toString();
}
