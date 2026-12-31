import { buildIndexNowPayload } from "../src/server/indexnow.ts";
import { INDEXNOW_KEY } from "../src/server/indexnow.ts";

const siteOrigin = "https://friendcheck.ai.studio";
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

const payload = buildIndexNowPayload(urls);
const keyFileResponse = await fetch(new URL(`/${INDEXNOW_KEY}.txt`, siteOrigin));
if (!keyFileResponse.ok || (await keyFileResponse.text()).trim() !== INDEXNOW_KEY) {
  throw new Error("The deployed IndexNow key file is missing or does not match. Publish the Development source before submitting URLs.");
}

const batchSize = 10_000;
let submitted = 0;
for (let offset = 0; offset < payload.urlList.length; offset += batchSize) {
  const batch = payload.urlList.slice(offset, offset + batchSize);
  const batchPayload = buildIndexNowPayload(batch);
  const result = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(batchPayload),
    signal: AbortSignal.timeout(30_000),
  });
  if (result.status !== 200 && result.status !== 202) {
    throw new Error(`IndexNow rejected batch ${Math.floor(offset / batchSize) + 1}: HTTP ${result.status}`);
  }
  submitted += batch.length;
  console.log(`Accepted batch ${Math.floor(offset / batchSize) + 1}: ${batch.length} URL(s), HTTP ${result.status}. Total: ${submitted}/${payload.urlList.length}.`);
}
console.log(`IndexNow accepted all ${submitted} sitemap URL(s). This confirms receipt, not indexing.`);
