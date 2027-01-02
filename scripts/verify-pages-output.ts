import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { INDEXNOW_KEY } from "../src/shared/indexnow.ts";

const DIST_DIR = path.resolve(process.cwd(), "dist");
const GSC_FILE = "google41c4af822451fe97.html";
const GSC_EXPECTED = "google-site-verification: google41c4af822451fe97.html\n";
const INDEXNOW_FILE = `${INDEXNOW_KEY}.txt`;
const REQUIRED_GUIDES = [
  "guides/best-friend-quiz/index.html",
  "guides/friendship-quizzes/index.html",
  "guides/group-quiz/index.html",
];
const EXPECTED_ROUTE_INCLUDES = ["/api/*", "/sitemap.xml", "/quizzes/*"];
const FORBIDDEN_CLIENT_STRINGS = [
  "recoveryCodeHash",
  "recovery_code_hash",
  "verifier_hash",
  "key_lookup_hash",
  "secret_hash",
  "creator_space_recovery",
  "creator_device_sessions",
  "pbkdf2-sha256:",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_VERIFY_URL",
  "CLOUDFLARE_API_TOKEN",
  "scrypt:",
];

function fail(message: string): never {
  console.error(`[verify-pages-output] FAILED: ${message}`);
  process.exit(1);
}

function readUtf8(relPath: string): string {
  const fullPath = path.join(DIST_DIR, relPath);
  if (!existsSync(fullPath)) {
    fail(`Missing required output file: dist/${relPath}`);
  }
  return readFileSync(fullPath, "utf8");
}

function checkRoutesJson(): void {
  const raw = readUtf8("_routes.json");
  const parsed = JSON.parse(raw) as {
    version?: number;
    include?: string[];
    exclude?: string[];
  };

  if (parsed.version !== 1 || !Array.isArray(parsed.include)) {
    fail("dist/_routes.json must specify version 1 and an include array.");
  }

  for (const required of EXPECTED_ROUTE_INCLUDES) {
    if (!parsed.include.includes(required)) {
      fail(`dist/_routes.json missing required include pattern: ${required}`);
    }
  }

  if (parsed.include.length !== EXPECTED_ROUTE_INCLUDES.length) {
    fail(
      `dist/_routes.json should only route dynamic paths (${EXPECTED_ROUTE_INCLUDES.join(", ")}) to protect Workers Free quota. Found: ${parsed.include.join(", ")}`,
    );
  }
}

function checkHeadersFile(): void {
  const raw = readUtf8("_headers");
  for (const required of [
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    "Permissions-Policy: camera=(self), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy: same-origin-allow-popups",
    "Content-Security-Policy:",
    "Cache-Control: no-store",
  ]) {
    if (!raw.includes(required)) {
      fail(`dist/_headers missing required directive: ${required}`);
    }
  }

  const cspLine = raw
    .split(/\r?\n/)
    .find((line) => line.trimStart().startsWith("Content-Security-Policy:"));
  if (!cspLine) {
    fail("dist/_headers is missing its Content-Security-Policy value.");
  }

  const directives = new Map(
    cspLine
      .slice(cspLine.indexOf(":") + 1)
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [name, ...sources] = part.split(/\s+/);
        return [name, sources] as const;
      }),
  );
  const requiredSources: Record<string, string[]> = {
    "script-src": ["https://accounts.google.com/gsi/client"],
    "connect-src": [
      "https://www.googleapis.com",
      "https://oauth2.googleapis.com",
      "https://accounts.google.com/gsi/",
    ],
    "frame-src": ["https://accounts.google.com/gsi/"],
  };

  for (const [directive, sources] of Object.entries(requiredSources)) {
    const configured = directives.get(directive) ?? [];
    for (const source of sources) {
      if (!configured.includes(source)) {
        fail(
          `dist/_headers Content-Security-Policy ${directive} is missing required source: ${source}`,
        );
      }
    }
  }
}

function checkVerificationFiles(): void {
  const gscContent = readUtf8(GSC_FILE);
  if (gscContent !== GSC_EXPECTED) {
    fail(
      `dist/${GSC_FILE} content mismatch (expected exact ${GSC_EXPECTED.length} bytes).`,
    );
  }

  const indexNowContent = readUtf8(INDEXNOW_FILE).trim();
  if (indexNowContent !== INDEXNOW_KEY) {
    fail(`dist/${INDEXNOW_FILE} content does not match INDEXNOW_KEY.`);
  }
}

function checkSeoAssets(): void {
  const robots = readUtf8("robots.txt");
  if (!robots.includes("Disallow: /api/") || !robots.includes("Sitemap:")) {
    fail("dist/robots.txt missing required Disallow or Sitemap directive.");
  }
  if (robots.includes("friendcheck.ai.studio")) {
    fail(
      "dist/robots.txt still references retired friendcheck.ai.studio origin.",
    );
  }

  for (const guide of REQUIRED_GUIDES) {
    const html = readUtf8(guide);
    if (!html.includes("<title>") || !html.includes('rel="canonical"')) {
      fail(`dist/${guide} missing title or canonical link.`);
    }
    if (html.includes("friendcheck.ai.studio")) {
      fail(
        `dist/${guide} still references retired friendcheck.ai.studio origin.`,
      );
    }
  }

  const privacyHtml = readUtf8("privacy/index.html");
  for (const required of [
    "FriendCheck Privacy Policy",
    "Google Drive",
    "drive.file",
    "encrypted",
  ]) {
    if (!privacyHtml.includes(required)) {
      fail(
        `dist/privacy/index.html missing required privacy disclosure: ${required}`,
      );
    }
  }
  const assetsDir = path.join(DIST_DIR, "assets");
  const privacyLinkFound = readdirSync(assetsDir).some((name) => {
    const full = path.join(assetsDir, name);
    return (
      statSync(full).isFile() &&
      name.endsWith(".js") &&
      readFileSync(full, "utf8").includes("/privacy/")
    );
  });
  if (!privacyLinkFound) {
    fail("Built application bundle is missing the public Privacy Policy link.");
  }
  const indexHtml = readUtf8("index.html");
  for (const required of [
    "<title>",
    'rel="canonical"',
    'property="og:title"',
    'property="og:description"',
    'type="application/ld+json"',
  ]) {
    if (!indexHtml.includes(required)) {
      fail(`dist/index.html missing required SEO tag: ${required}`);
    }
  }
  if (indexHtml.includes("friendcheck.ai.studio")) {
    fail(
      "dist/index.html still references retired friendcheck.ai.studio origin.",
    );
  }

  const socialPngPath = path.join(DIST_DIR, "friendcheck-social.png");
  if (!existsSync(socialPngPath)) {
    fail("Missing dist/friendcheck-social.png");
  }
  const png = readFileSync(socialPngPath);
  const pngSignature = "89504e470d0a1a0a";
  if (png.subarray(0, 8).toString("hex") !== pngSignature || png.length < 24) {
    fail("dist/friendcheck-social.png is not a valid PNG file.");
  }
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  if (width !== 1200 || height !== 630) {
    fail(
      `dist/friendcheck-social.png must be 1200x630 (found ${width}x${height}).`,
    );
  }
}

function checkClientBundleSecrets(): void {
  const assetsDir = path.join(DIST_DIR, "assets");
  if (!existsSync(assetsDir)) {
    fail("Missing dist/assets directory.");
  }

  const entries = readdirSync(assetsDir);
  const jsFiles = entries.filter((name) => {
    const full = path.join(assetsDir, name);
    return statSync(full).isFile() && name.endsWith(".js");
  });
  if (jsFiles.length === 0) {
    fail("No built JS bundles found in dist/assets.");
  }

  for (const file of jsFiles) {
    const content = readFileSync(path.join(assetsDir, file), "utf8");
    for (const forbidden of FORBIDDEN_CLIENT_STRINGS) {
      if (content.includes(forbidden)) {
        fail(
          `Client bundle dist/assets/${file} unexpectedly contains server-only marker "${forbidden}".`,
        );
      }
    }
  }
}

if (!existsSync(DIST_DIR)) {
  fail("dist directory does not exist. Run vite build first.");
}

checkRoutesJson();
checkHeadersFile();
checkVerificationFiles();
checkSeoAssets();
checkClientBundleSecrets();

console.log(
  "[verify-pages-output] PASSED: _routes.json, _headers, verification files, SEO assets, 1200x630 social PNG, and bundle secret scan are all clean.",
);
