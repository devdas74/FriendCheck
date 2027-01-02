import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  generateGuestName,
  generateOpaqueToken,
  generateRecoveryCode,
  generateSlug,
  hashRecoveryCode,
  hashToken,
  normalizeRecoveryCode,
  parseCookies,
  serializeCookie,
  verifyRecoveryCode,
} from "../src/worker/crypto.ts";
import { getTrustedClientIp, verifySameOrigin } from "../src/worker/http.ts";
import { isAdminAllowedFeaturePath } from "../src/shared/featureAvailability.ts";
import { onRequest as pagesMiddleware } from "../functions/_middleware.ts";
import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_TTL_MS,
  createAdminSessionToken,
  isAdminSessionAuthorized,
  verifyAdminAccessKey,
} from "../src/worker/adminAuth.ts";
import { enforcePersistentRateLimit } from "../src/worker/rateLimit.ts";
import {
  isTurnstileEnforced,
  verifyTurnstileToken,
} from "../src/worker/turnstile.ts";
import {
  createQuizSchema,
  isAcceptableNickname,
  isAcceptableUserContent,
  submitAttemptSchema,
} from "../src/shared/validation.ts";
import {
  buildChallengeMessage,
  buildWhatsAppShareUrl,
  extractQuizSlug,
  formatDuration,
} from "../src/utils/share.ts";
import type { Env } from "../src/worker/env.ts";

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    ASSETS: {} as Fetcher,
    ENVIRONMENT: "development",
    ...overrides,
  };
}

describe("Web Crypto & cookie utilities", () => {
  test("recovery code generation uses unbiased format and PBKDF2-HMAC-SHA256 round-trips cleanly", async () => {
    for (let i = 0; i < 200; i += 1) {
      const generated = generateRecoveryCode();
      assert.match(
        generated,
        /^FC-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/,
      );
    }

    const code = generateRecoveryCode();
    const hash = await hashRecoveryCode(code);
    assert.match(hash, /^pbkdf2-sha256:100000:[0-9a-f]{32}:[0-9a-f]{64}$/);

    assert.equal(await verifyRecoveryCode(code, hash), true);
    assert.equal(
      await verifyRecoveryCode(code.toLowerCase().replaceAll("-", " "), hash),
      true,
    );
    assert.equal(await verifyRecoveryCode("FC-AAAA-BBBB-CCCC", hash), false);
    assert.equal(normalizeRecoveryCode("fc-ab12 cd34 ef56"), "FCAB12CD34EF56");
  });

  test("legacy scrypt hashes and malformed hashes fail closed", async () => {
    assert.equal(
      await verifyRecoveryCode("FC-AAAA-BBBB-CCCC", "scrypt:abc:def"),
      false,
    );
    assert.equal(await verifyRecoveryCode("FC-AAAA-BBBB-CCCC", ""), false);
    assert.equal(
      await verifyRecoveryCode("FC-AAAA-BBBB-CCCC", "pbkdf2-sha256:999:a:b"),
      false,
    );
  });

  test("opaque tokens, slugs, SHA-256 hashing, guest names, and cookies work cleanly", async () => {
    const slug = generateSlug();
    assert.match(slug, /^[A-Za-z0-9_-]{10,}$/);
    const token = generateOpaqueToken();
    assert.ok(token.length >= 24);
    const h1 = await hashToken(token);
    const h2 = await hashToken(token);
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
    assert.match(generateGuestName(), /^Guest [A-Z][a-z]+ [1-9][0-9]$/);

    const cookieStr = serializeCookie("fc_creator", "abc123", {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/api",
      maxAge: 600,
    });
    assert.match(cookieStr, /HttpOnly/i);
    assert.match(cookieStr, /Secure/i);
    assert.match(cookieStr, /SameSite=Lax/i);
    assert.match(cookieStr, /Path=\/api/i);

    const parsed = parseCookies(
      new Request("https://friendcheck.devdas74.com/api/quizzes", {
        headers: { Cookie: "fc_creator=abc123; fc_participant=xyz789" },
      }),
    );
    assert.equal(parsed.get("fc_creator"), "abc123");
    assert.equal(parsed.get("fc_participant"), "xyz789");
  });
});

describe("Trusted IP & same-origin enforcement", () => {
  test("getTrustedClientIp trusts CF-Connecting-IP only and ignores spoofed X-Forwarded-For", () => {
    const spoofed = new Request(
      "https://friendcheck.devdas74.com/api/quizzes",
      {
        headers: { "X-Forwarded-For": "203.0.113.1, 198.51.100.77" },
      },
    );
    assert.equal(getTrustedClientIp(spoofed), "local-dev");

    const cloudflare = new Request(
      "https://friendcheck.devdas74.com/api/quizzes",
      {
        headers: {
          "CF-Connecting-IP": "198.51.100.42",
          "X-Forwarded-For": "203.0.113.1",
        },
      },
    );
    assert.equal(getTrustedClientIp(cloudflare), "198.51.100.42");
  });

  test("verifySameOrigin accepts exact match and rejects missing or cross-origin requests", () => {
    const missing = new Request(
      "https://friendcheck.devdas74.com/api/quizzes",
      {
        method: "POST",
      },
    );
    assert.equal(verifySameOrigin(missing)?.status, 403);

    const foreign = new Request(
      "https://friendcheck.devdas74.com/api/quizzes",
      {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      },
    );
    assert.equal(verifySameOrigin(foreign)?.status, 403);

    const valid = new Request("https://friendcheck.devdas74.com/api/quizzes", {
      method: "POST",
      headers: { Origin: "https://friendcheck.devdas74.com" },
    });
    assert.equal(verifySameOrigin(valid), null);
  });
});

describe("Persistent rate limiter failure handling", () => {
  test("returns 503 with Retry-After when D1 fails", async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      const response = await enforcePersistentRateLimit(
        {} as D1Database,
        new Request("https://friendcheck.devdas74.com/api/quizzes", {
          method: "POST",
          headers: { "CF-Connecting-IP": "198.51.100.99" },
        }),
        { name: "unit_test", windowMs: 60_000, maxRequests: 5 },
        async () => {
          throw new Error("simulated D1 outage");
        },
      );
      assert.ok(response);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get("Retry-After"), "30");
      const body = (await response.json()) as { error: string };
      assert.match(body.error, /temporarily unavailable/i);
    } finally {
      console.error = originalConsoleError;
    }
  });
});

describe("Turnstile verification", () => {
  test("fails closed when enforced (preview, production, TURNSTILE_REQUIRED=true) without secret", async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      assert.equal(isTurnstileEnforced(fakeEnv()), false);
      assert.equal(
        isTurnstileEnforced(fakeEnv({ TURNSTILE_REQUIRED: "true" })),
        true,
      );
      assert.equal(
        isTurnstileEnforced(fakeEnv({ ENVIRONMENT: "preview" })),
        true,
      );
      assert.equal(
        isTurnstileEnforced(fakeEnv({ ENVIRONMENT: "production" })),
        true,
      );

      for (const enforcedEnv of [
        fakeEnv({ TURNSTILE_REQUIRED: "true" }),
        fakeEnv({ ENVIRONMENT: "preview" }),
        fakeEnv({ ENVIRONMENT: "production" }),
      ]) {
        await assert.rejects(
          () =>
            verifyTurnstileToken(
              enforcedEnv,
              new Request("https://friendcheck.devdas74.com/api/quizzes", {
                method: "POST",
              }),
              "token",
              "create_quiz",
            ),
          (err: any) => err.status === 503,
        );
      }
    } finally {
      console.error = originalConsoleError;
    }
  });

  test("validates token presence, Siteverify result, exact raw action match, allowlist enforcement, hostname, and network failure", async () => {
    const env = fakeEnv({
      ENVIRONMENT: "production",
      TURNSTILE_REQUIRED: "true",
      TURNSTILE_SECRET_KEY: "test-secret",
      ALLOWED_TURNSTILE_HOSTNAMES: "friendcheck.devdas74.com",
    });
    const req = new Request("https://friendcheck.devdas74.com/api/quizzes", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.12" },
    });

    // Missing token -> 400
    await assert.rejects(
      () => verifyTurnstileToken(env, req, "", "create_quiz"),
      (err: any) => err.status === 400,
    );

    // Success + exact matching action + allowed hostname -> resolves
    await verifyTurnstileToken(
      env,
      req,
      "good-token",
      "create_quiz",
      async () =>
        Response.json({
          success: true,
          action: "create_quiz",
          hostname: "friendcheck.devdas74.com",
        }),
    );

    // Invalid token -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(env, req, "bad-token", "create_quiz", async () =>
          Response.json({
            success: false,
            "error-codes": ["invalid-input-response"],
          }),
        ),
      (err: any) => err.status === 403,
    );

    // Missing action -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(
          env,
          req,
          "missing-action",
          "create_quiz",
          async () =>
            Response.json({
              success: true,
              hostname: "friendcheck.devdas74.com",
            }),
        ),
      (err: any) => err.status === 403,
    );

    // Empty, whitespace-only, whitespace-padded, wrong-case, and mismatched actions -> 403
    for (const invalidAction of [
      "",
      "   ",
      " create_quiz ",
      " create_quiz",
      "create_quiz ",
      "CREATE_QUIZ",
      "submit_attempt",
    ]) {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            env,
            req,
            "invalid-action",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: invalidAction,
                hostname: "friendcheck.devdas74.com",
              }),
          ),
        (err: any) => err.status === 403,
      );
    }

    // Missing / empty / whitespace hostname -> 403
    for (const invalidHost of [undefined, "", "   "]) {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            env,
            req,
            "invalid-host",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: "create_quiz",
                ...(invalidHost === undefined ? {} : { hostname: invalidHost }),
              }),
          ),
        (err: any) => err.status === 403,
      );
    }

    // Missing allowlist fails closed (503) in EVERY enforced environment, and wildcards fail closed (503)
    const origErrorAllowlist = console.error;
    console.error = () => {};
    try {
      for (const badAllowlistEnv of [
        fakeEnv({
          ENVIRONMENT: "development",
          TURNSTILE_SECRET_KEY: "test-secret",
        }),
        fakeEnv({
          ENVIRONMENT: "preview",
          TURNSTILE_REQUIRED: "true",
          TURNSTILE_SECRET_KEY: "test-secret",
        }),
        fakeEnv({
          ENVIRONMENT: "production",
          TURNSTILE_REQUIRED: "true",
          TURNSTILE_SECRET_KEY: "test-secret",
        }),
        fakeEnv({
          ENVIRONMENT: "preview",
          TURNSTILE_REQUIRED: "true",
          TURNSTILE_SECRET_KEY: "test-secret",
          ALLOWED_TURNSTILE_HOSTNAMES: "*.friendcheck.pages.dev",
        }),
      ]) {
        await assert.rejects(
          () =>
            verifyTurnstileToken(
              badAllowlistEnv,
              req,
              "missing-or-wildcard-allowlist",
              "create_quiz",
              async () =>
                Response.json({
                  success: true,
                  action: "create_quiz",
                  hostname: "development.friendcheck.pages.dev",
                }),
            ),
          (err: any) => err.status === 503,
        );
      }
    } finally {
      console.error = origErrorAllowlist;
    }

    // Preview allowlist: explicitly allowed hostname succeeds; unexpected & production hostnames rejected (403)
    const previewEnv = fakeEnv({
      ENVIRONMENT: "preview",
      TURNSTILE_REQUIRED: "true",
      TURNSTILE_SECRET_KEY: "test-secret",
      ALLOWED_TURNSTILE_HOSTNAMES: "development.friendcheck.pages.dev",
    });
    const previewReq = new Request(
      "https://development.friendcheck.pages.dev/api/quizzes",
      {
        method: "POST",
        headers: { "CF-Connecting-IP": "198.51.100.12" },
      },
    );
    await verifyTurnstileToken(
      previewEnv,
      previewReq,
      "preview-good",
      "create_quiz",
      async () =>
        Response.json({
          success: true,
          action: "create_quiz",
          hostname: "development.friendcheck.pages.dev",
        }),
    );
    for (const badPreviewHost of [
      "abc123.friendcheck.pages.dev",
      "friendcheck.devdas74.com",
      "attacker.example",
    ]) {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            previewEnv,
            previewReq,
            "preview-bad-host",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: "create_quiz",
                hostname: badPreviewHost,
              }),
          ),
        (err: any) => err.status === 403,
      );
    }

    // Production unexpected hostname -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(env, req, "bad-host", "create_quiz", async () =>
          Response.json({
            success: true,
            action: "create_quiz",
            hostname: "attacker.example",
          }),
        ),
      (err: any) => err.status === 403,
    );

    // Network outage -> 503 fail closed
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            env,
            req,
            "net-fail",
            "create_quiz",
            async () => {
              throw new Error("Siteverify unreachable");
            },
          ),
        (err: any) => err.status === 503,
      );
    } finally {
      console.error = originalConsoleError;
    }
  });
});

describe("Validation and pure utility helpers", () => {
  test("abuse filters and reserved nickname checks block evasion without false positives", () => {
    assert.equal(isAcceptableUserContent("Weekend chai and music"), true);
    assert.equal(isAcceptableUserContent("Fuuuuuck this quiz"), false);
    assert.equal(isAcceptableNickname("Riya"), true);
    assert.equal(isAcceptableNickname("FriendCheck\u200B Support"), false);
    assert.equal(isAcceptableNickname("kill yourself"), false);
  });

  test("strict schemas reject spoofed durationSeconds and >10 questions", () => {
    assert.equal(
      submitAttemptSchema.safeParse({
        playerName: "Speed",
        durationSeconds: 1,
        answers: [
          {
            questionId: "550e8400-e29b-41d4-a716-446655440000",
            selectedOptionIndex: 0,
          },
        ],
      }).success,
      false,
    );

    assert.equal(
      createQuizSchema.safeParse({
        title: "Too many",
        category: "Friendship",
        creatorName: "Tester",
        questions: Array.from({ length: 11 }, (_, i) => ({
          prompt: `Q${i + 1}`,
          options: ["A", "B"],
          correctOptionIndex: 0,
        })),
      }).success,
      false,
    );
  });

  test("share helpers parse links, encode WhatsApp URLs, and format duration", () => {
    assert.equal(
      extractQuizSlug("https://friendcheck.devdas74.com/?quiz=AbC123_xyz-9"),
      "AbC123_xyz-9",
    );
    assert.equal(extractQuizSlug("javascript:alert(1)"), null);
    const msg = buildChallengeMessage(
      "Rohan Quiz",
      4,
      5,
      80,
      "https://friendcheck.devdas74.com/quizzes/abc123/",
    );
    assert.match(msg, /4\/5/);
    assert.ok(buildWhatsAppShareUrl(msg).startsWith("https://wa.me/?text="));
    assert.equal(formatDuration(125), "2m 5s");
  });
});

describe("Private administrator sessions", () => {
  const secret = "test-administrator-access-key-with-more-than-32-characters";

  test("validates administrator keys without accepting short or incorrect values", async () => {
    assert.equal(await verifyAdminAccessKey(secret, secret), true);
    assert.equal(await verifyAdminAccessKey("x".repeat(32), secret), false);
    assert.equal(await verifyAdminAccessKey("short", secret), false);
    assert.equal(await verifyAdminAccessKey(secret, undefined), false);
    assert.equal(await verifyAdminAccessKey(secret, "short"), false);
  });

  test("issues an HttpOnly-cookie-compatible signed session and rejects tampering", async () => {
    const now = 1_800_000_000_000;
    const token = await createAdminSessionToken(secret, now);
    assert.ok(token);
    const request = new Request(
      "https://friendcheck.example/api/admin/session",
      {
        headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
      },
    );
    assert.equal(await isAdminSessionAuthorized(request, secret, now), true);
    assert.equal(
      await isAdminSessionAuthorized(
        request,
        "different-secret-key-which-is-long-enough",
        now,
      ),
      false,
    );

    const tampered = (token!.startsWith("A") ? "B" : "A") + token!.slice(1);
    const tamperedRequest = new Request(
      "https://friendcheck.example/api/admin/session",
      {
        headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${tampered}` },
      },
    );
    assert.equal(
      await isAdminSessionAuthorized(tamperedRequest, secret, now),
      false,
    );
  });

  test("rejects expired, malformed, and unconfigured administrator sessions", async () => {
    const issuedAt = 1_800_000_000_000;
    const token = await createAdminSessionToken(secret, issuedAt);
    assert.ok(token);
    const request = new Request(
      "https://friendcheck.example/api/admin/session",
      {
        headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}` },
      },
    );
    assert.equal(
      await isAdminSessionAuthorized(
        request,
        secret,
        issuedAt + ADMIN_SESSION_TTL_MS + 1,
      ),
      false,
    );
    assert.equal(await isAdminSessionAuthorized(request, undefined), false);
    const malformed = new Request(
      "https://friendcheck.example/api/admin/session",
      {
        headers: { Cookie: `${ADMIN_SESSION_COOKIE_NAME}=not-a-valid-token` },
      },
    );
    assert.equal(await isAdminSessionAuthorized(malformed, secret), false);
  });
});

describe("Administrator feature-test allowlist", () => {
  test("allows only the explicitly approved feature API paths", () => {
    assert.equal(
      isAdminAllowedFeaturePath("creatorSpace", "/api/creator-space"),
      true,
    );
    assert.equal(
      isAdminAllowedFeaturePath("creatorSpace", "/api/creator-space/devices"),
      true,
    );
    assert.equal(
      isAdminAllowedFeaturePath("googleDrive", "/api/google/oauth-code"),
      true,
    );
    assert.equal(
      isAdminAllowedFeaturePath("supportReports", "/api/support/admin/reports"),
      true,
    );
    assert.equal(
      isAdminAllowedFeaturePath(
        "supportReports",
        "/api/support/admin/reports/123",
      ),
      true,
    );
    assert.equal(
      isAdminAllowedFeaturePath("supportReports", "/api/support/reports"),
      false,
    );
    assert.equal(
      isAdminAllowedFeaturePath("supportReports", "/api/support/admin/other"),
      false,
    );
    assert.equal(
      isAdminAllowedFeaturePath("googleDrive", "/api/google/other"),
      false,
    );
    assert.equal(
      isAdminAllowedFeaturePath("creatorSpace", "/api/quizzes"),
      false,
    );
  });
});


describe("Administrator readiness-gate middleware", () => {
  const secret = "middleware-test-admin-key-with-at-least-32-characters";

  async function invokeMiddleware(request: Request): Promise<Response> {
    const context = {
      request,
      env: fakeEnv({
        DB: undefined as unknown as D1Database,
        ADMIN_ACCESS_KEY: secret,
      }),
      next: async () => new Response("route reached", { status: 200 }),
      waitUntil: () => {},
    } as unknown as Parameters<typeof pagesMiddleware>[0];
    return pagesMiddleware(context);
  }

  test("keeps public visitors blocked while allowing an authenticated admin on an allowlisted path", async () => {
    const publicResponse = await invokeMiddleware(
      new Request("https://friendcheck.example/api/creator-space"),
    );
    assert.equal(publicResponse.status, 503);

    const token = await createAdminSessionToken(secret);
    assert.ok(token);
    const adminResponse = await invokeMiddleware(
      new Request("https://friendcheck.example/api/creator-space", {
        headers: {
          Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`,
        },
      }),
    );
    assert.equal(adminResponse.status, 200);
    assert.equal(await adminResponse.text(), "route reached");
  });

  test("does not let an administrator session bypass unrelated gated support APIs", async () => {
    const token = await createAdminSessionToken(secret);
    assert.ok(token);
    const response = await invokeMiddleware(
      new Request("https://friendcheck.example/api/support/reports", {
        headers: {
          Cookie: `${ADMIN_SESSION_COOKIE_NAME}=${token}`,
        },
      }),
    );
    assert.equal(response.status, 503);
  });
});
