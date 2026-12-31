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
  test("fails closed when TURNSTILE_REQUIRED=true or ENVIRONMENT=production without secret", async () => {
    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      assert.equal(isTurnstileEnforced(fakeEnv()), false);
      assert.equal(
        isTurnstileEnforced(fakeEnv({ TURNSTILE_REQUIRED: "true" })),
        true,
      );
      assert.equal(
        isTurnstileEnforced(fakeEnv({ ENVIRONMENT: "production" })),
        true,
      );

      await assert.rejects(
        () =>
          verifyTurnstileToken(
            fakeEnv({ TURNSTILE_REQUIRED: "true" }),
            new Request("https://friendcheck.devdas74.com/api/quizzes", {
              method: "POST",
            }),
            "token",
            "create_quiz",
          ),
        (err: any) => err.status === 503,
      );
    } finally {
      console.error = originalConsoleError;
    }
  });

  test("validates token presence, Siteverify result, action match, hostname, and network failure", async () => {
    const env = fakeEnv({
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

    // Success + matching action + allowed hostname -> resolves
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

    // Empty / whitespace action -> 403
    for (const emptyAction of ["", "   "]) {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            env,
            req,
            "empty-action",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: emptyAction,
                hostname: "friendcheck.devdas74.com",
              }),
          ),
        (err: any) => err.status === 403,
      );
    }

    // Wrong action -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(
          env,
          req,
          "wrong-action",
          "create_quiz",
          async () =>
            Response.json({
              success: true,
              action: "submit_attempt",
              hostname: "friendcheck.devdas74.com",
            }),
        ),
      (err: any) => err.status === 403,
    );

    // Missing hostname -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(
          env,
          req,
          "missing-host",
          "create_quiz",
          async () =>
            Response.json({
              success: true,
              action: "create_quiz",
            }),
        ),
      (err: any) => err.status === 403,
    );

    // Empty / whitespace hostname -> 403
    for (const emptyHost of ["", "   "]) {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            env,
            req,
            "empty-host",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: "create_quiz",
                hostname: emptyHost,
              }),
          ),
        (err: any) => err.status === 403,
      );
    }

    // Missing hostname even when ALLOWED_TURNSTILE_HOSTNAMES is unset -> 403
    await assert.rejects(
      () =>
        verifyTurnstileToken(
          fakeEnv({ TURNSTILE_SECRET_KEY: "test-secret" }),
          req,
          "missing-host-no-allowlist",
          "create_quiz",
          async () =>
            Response.json({
              success: true,
              action: "create_quiz",
            }),
        ),
      (err: any) => err.status === 403,
    );

    // Missing ALLOWED_TURNSTILE_HOSTNAMES in production -> 503 fail closed
    const origErrorProd = console.error;
    console.error = () => {};
    try {
      await assert.rejects(
        () =>
          verifyTurnstileToken(
            fakeEnv({
              ENVIRONMENT: "production",
              TURNSTILE_SECRET_KEY: "test-secret",
            }),
            req,
            "prod-missing-allowlist",
            "create_quiz",
            async () =>
              Response.json({
                success: true,
                action: "create_quiz",
                hostname: "friendcheck.devdas74.com",
              }),
          ),
        (err: any) => err.status === 503,
      );
    } finally {
      console.error = origErrorProd;
    }

    // Unexpected hostname -> 403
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
