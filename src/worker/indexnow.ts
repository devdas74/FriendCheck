import {
  INDEXNOW_ENDPOINT,
  buildIndexNowPayload,
} from "../shared/indexnow.ts";
import { resolveSiteOrigin } from "../shared/seo.ts";
import type { Env } from "./env.ts";

/**
 * Best-effort IndexNow ping. Runs only in production so local dev and tests
 * never notify search engines about unpublished URLs.
 */
export async function submitIndexNowUrls(
  env: Env,
  urls: string[],
): Promise<void> {
  if (env.ENVIRONMENT !== "production" || urls.length === 0) return;

  try {
    const origin = resolveSiteOrigin(env.SITE_ORIGIN);
    const payload = buildIndexNowPayload(urls, origin);
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });

    if (response.status === 200 || response.status === 202) {
      console.info(
        `IndexNow accepted ${payload.urlList.length} FriendCheck URL notification(s) (HTTP ${response.status}).`,
      );
      return;
    }

    console.warn(
      `IndexNow notification was not accepted (HTTP ${response.status}).`,
    );
  } catch (error) {
    console.warn(
      "IndexNow notification failed; the sitemap remains available for discovery.",
      error,
    );
  }
}
