import {
  INDEXNOW_ENDPOINT,
  INDEXNOW_KEY,
  buildIndexNowPayload,
} from "../src/shared/indexnow.ts";
import { resolveSiteOrigin } from "../src/shared/seo.ts";

const siteOrigin = resolveSiteOrigin(process.env.SITE_ORIGIN);
const sitemapUrl = new URL("/sitemap.xml", siteOrigin);
const response = await fetch(sitemapUrl, {
  signal: AbortSignal.timeout(30_000),
});
if (!response.ok) {
  throw new Error(`Sitemap request failed: HTTP ${response.status}`);
}

const xml = await response.text();
const urls = [...xml.matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map((match) =>
  (match[1] ?? "")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .trim(),
);
if (urls.length === 0) throw new Error("The sitemap contains no URLs.");

const payload = buildIndexNowPayload(urls, siteOrigin);
const keyFileResponse = await fetch(
  new URL(`/${INDEXNOW_KEY}.txt`, siteOrigin),
);
if (
  !keyFileResponse.ok ||
  (await keyFileResponse.text()).trim() !== INDEXNOW_KEY
) {
  throw new Error(
    `The deployed IndexNow key file at ${siteOrigin}/${INDEXNOW_KEY}.txt is missing or does not match.`,
  );
}

const batchSize = 10_000;
let submitted = 0;
for (let offset = 0; offset < payload.urlList.length; offset += batchSize) {
  const batch = payload.urlList.slice(offset, offset + batchSize);
  const batchPayload = buildIndexNowPayload(batch, siteOrigin);
  const result = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(batchPayload),
    signal: AbortSignal.timeout(30_000),
  });
  if (result.status !== 200 && result.status !== 202) {
    throw new Error(
      `IndexNow rejected batch ${Math.floor(offset / batchSize) + 1}: HTTP ${result.status}`,
    );
  }
  submitted += batch.length;
  console.log(
    `Accepted batch ${Math.floor(offset / batchSize) + 1}: ${batch.length} URL(s), HTTP ${result.status}. Total: ${submitted}/${payload.urlList.length}.`,
  );
}
console.log(
  `IndexNow accepted all ${submitted} sitemap URL(s) for ${siteOrigin}. This confirms receipt, not indexing.`,
);
