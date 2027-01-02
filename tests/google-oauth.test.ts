import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { onRequestPost } from "../functions/api/google/oauth-code.ts";
import { BASE_SECURITY_HEADERS, HTML_CSP_HEADER } from "../src/worker/http.ts";

const origin = "https://friendcheck.devdas74.com";
function mockDb() {
  return {
    prepare() {
      return {
        bind() {
          return {
            async first() {
              return { count: 1, reset_at: Date.now() + 60_000 };
            },
          };
        },
      };
    },
  };
}
function context(
  options: {
    origin?: string;
    requestedWith?: string;
    contentType?: string;
    body?: string;
  } = {},
) {
  const request = new Request(
    `${options.origin ?? origin}/api/google/oauth-code`,
    {
      method: "POST",
      headers: {
        Origin: options.origin ?? origin,
        "X-Requested-With": options.requestedWith ?? "XmlHttpRequest",
        "Content-Type":
          options.contentType ?? "application/x-www-form-urlencoded",
      },
      body: options.body ?? new URLSearchParams({ code: "single-use-code" }),
    },
  );
  return {
    request,
    env: {
      DB: mockDb(),
      ENVIRONMENT: "production",
      SITE_ORIGIN: origin,
      GOOGLE_OAUTH_CLIENT_ID: "public-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "server-only-secret",
    },
  } as never;
}

test("OAuth code exchange rejects a missing popup CSRF header", async () => {
  assert.equal(
    (await onRequestPost(context({ requestedWith: "" }))).status,
    403,
  );
});
test("OAuth code exchange rejects an untrusted Origin", async () => {
  assert.equal(
    (await onRequestPost(context({ origin: "https://attacker.example" })))
      .status,
    403,
  );
});
test("OAuth code exchange rejects non-form requests", async () => {
  assert.equal(
    (await onRequestPost(context({ contentType: "application/json" }))).status,
    415,
  );
});
test("OAuth code exchange rejects a missing authorization code", async () => {
  assert.equal(
    (await onRequestPost(context({ body: new URLSearchParams() }))).status,
    400,
  );
});
test("OAuth code exchange fails closed when server credentials are absent", async () => {
  const ctx = context() as unknown as {
    request: Request;
    env: { GOOGLE_OAUTH_CLIENT_SECRET?: string };
  };
  ctx.env.GOOGLE_OAUTH_CLIENT_SECRET = undefined;
  assert.equal((await onRequestPost(ctx as never)).status, 503);
});
test("OAuth code exchange returns only a short-lived access token", async () => {
  const originalFetch = globalThis.fetch;
  let exchangeBody = new URLSearchParams();
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    exchangeBody = new URLSearchParams(String(init?.body ?? ""));
    return Response.json({
      access_token: "short-lived-access-token",
      expires_in: 3600,
      refresh_token: "must-never-reach-browser",
    });
  }) as typeof fetch;
  try {
    const response = await onRequestPost(context());
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), [
      "access_token",
      "expires_in",
      "token_type",
    ]);
    assert.equal(body.access_token, "short-lived-access-token");
    assert.equal(body.expires_in, 3600);
    assert.equal(exchangeBody.get("code"), "single-use-code");
    assert.equal(exchangeBody.get("client_id"), "public-client-id");
    assert.equal(exchangeBody.get("client_secret"), "server-only-secret");
    assert.equal(exchangeBody.get("redirect_uri"), origin);
    assert.equal(exchangeBody.get("grant_type"), "authorization_code");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("OAuth code exchange does not disclose upstream token errors", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json(
      { error: "invalid_grant", error_description: "private detail" },
      { status: 400 },
    )) as typeof fetch;
  try {
    const response = await onRequestPost(context());
    assert.equal(response.status, 502);
    const body = (await response.json()) as { error: string };
    assert.equal(body.error.includes("private detail"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("static and Worker security policies support the GIS popup flow", () => {
  assert.equal(
    BASE_SECURITY_HEADERS["Cross-Origin-Opener-Policy"],
    "same-origin-allow-popups",
  );
  assert.ok(HTML_CSP_HEADER.includes("https://accounts.google.com/gsi/client"));
  assert.ok(HTML_CSP_HEADER.includes("https://accounts.google.com/gsi/;"));
  const staticHeaders = readFileSync("public/_headers", "utf8");
  assert.ok(
    staticHeaders.includes(
      "Cross-Origin-Opener-Policy: same-origin-allow-popups",
    ),
  );
  assert.ok(staticHeaders.includes("https://accounts.google.com/gsi/client"));
  assert.ok(staticHeaders.includes("https://accounts.google.com/gsi/"));
});
