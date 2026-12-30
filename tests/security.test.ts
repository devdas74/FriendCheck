import test, { after, describe } from "node:test";
import assert from "node:assert/strict";
import { createPersistentRateLimiter } from "../src/server/rateLimit.ts";
import { pool } from "../src/db/index.ts";
import { purgeExpiredDeletedQuizzes } from "../src/server/quizService.ts";
import {
  buildChallengeMessage,
  buildWhatsAppShareUrl,
  extractQuizSlug,
  formatDuration,
} from "../src/utils/share.ts";

const BASE_URL = process.env["TEST_BASE_URL"] || "http://127.0.0.1:3000";

class CookieJar {
  private cookies = new Map<string, string>();

  capture(res: Response) {
    const getSetCookie = (
      res.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const rawList =
      typeof getSetCookie === "function" ? getSetCookie.call(res.headers) : [];
    for (const raw of rawList) {
      const firstPart = raw.split(";")[0];
      const eq = firstPart.indexOf("=");
      if (eq === -1) continue;
      const name = firstPart.slice(0, eq).trim();
      const value = firstPart.slice(eq + 1).trim();
      if (!value || /max-age=0/i.test(raw)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  rawSet(name: string, value: string) {
    this.cookies.set(name, value);
  }
}

async function apiFetch(
  path: string,
  options: RequestInit = {},
  jar?: CookieJar,
): Promise<{ res: Response; json: Record<string, any> }> {
  const headers = new Headers(options.headers);
  if (typeof options.body === "string" && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const method = (options.method || "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(method) && !headers.has("Origin")) {
    headers.set("Origin", new URL(BASE_URL).origin);
  }
  if (jar) {
    const cookieHeader = jar.header();
    if (cookieHeader) headers.set("Cookie", cookieHeader);
  }
  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  if (jar) jar.capture(res);
  const text = await res.text();
  let json: Record<string, any> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { res, json };
}

function sampleQuestions() {
  return [
    {
      prompt: "Favorite weekend drink?",
      options: ["Masala chai", "Cold coffee", "Lemon soda"],
      correctOptionIndex: 0,
      note: "Chai beats everything on Sunday.",
    },
    {
      prompt: "Go-to late-night snack?",
      options: ["Maggi", "Samosa", "Popcorn"],
      correctOptionIndex: 1,
      note: "Hot samosa with chutney.",
    },
    {
      prompt: "Preferred travel vibe?",
      options: ["Mountains", "Beach", "City break"],
      correctOptionIndex: 2,
    },
  ];
}

const createdSlugsToCleanup: Array<{ slug: string; jar: CookieJar }> = [];

after(async () => {
  for (const item of createdSlugsToCleanup) {
    await apiFetch(
      `/api/quizzes/${item.slug}`,
      { method: "DELETE" },
      item.jar,
    ).catch(() => {});
  }
});

describe("Pure utility helpers", () => {
  test("extractQuizSlug parses full URLs, query fragments, and raw slugs safely", () => {
    assert.equal(
      extractQuizSlug("https://friendcheck.example/?quiz=AbC123_xyz-9"),
      "AbC123_xyz-9",
    );
    assert.equal(extractQuizSlug("?quiz=hello_123456"), "hello_123456");
    assert.equal(extractQuizSlug("rawSlug9876"), "rawSlug9876");
    assert.equal(extractQuizSlug(""), null);
    assert.equal(extractQuizSlug("javascript:alert(1)"), null);
    assert.equal(extractQuizSlug("https://example.com/no-quiz-param"), null);
  });

  test("buildChallengeMessage & buildWhatsAppShareUrl encode safely", () => {
    const msg = buildChallengeMessage(
      "Rohan Quiz",
      4,
      5,
      80,
      "https://example.com/?quiz=abc123",
    );
    assert.match(msg, /4\/5/);
    assert.match(msg, /80%/);
    const waUrl = buildWhatsAppShareUrl(msg);
    assert.ok(waUrl.startsWith("https://wa.me/?text="));
    assert.ok(waUrl.includes(encodeURIComponent("Rohan Quiz")));
  });

  test("formatDuration formats seconds and minutes cleanly", () => {
    assert.equal(formatDuration(42), "42s");
    assert.equal(formatDuration(60), "1m");
    assert.equal(formatDuration(125), "2m 5s");
  });
});

describe("Persistent rate limiter failure handling", () => {
  test("returns 503 and never calls next when the shared store fails", async () => {
    const limiter = createPersistentRateLimiter({
      name: "unit_test",
      windowMs: 60_000,
      maxRequests: 5,
      consume: async () => {
        throw new Error("simulated PostgreSQL outage");
      },
    });

    const headers = new Map<string, string>();
    const response: any = {
      statusCode: 200,
      body: null,
      setHeader(name: string, value: string) {
        headers.set(name, value);
        return this;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
    };
    let nextCalled = false;
    const originalConsoleError = console.error;
    console.error = () => {};

    try {
      await limiter(
        { ip: "192.0.2.10", socket: { remoteAddress: "192.0.2.10" } } as any,
        response,
        () => {
          nextCalled = true;
        },
      );
    } finally {
      console.error = originalConsoleError;
    }

    assert.equal(response.statusCode, 503);
    assert.equal(headers.get("Retry-After"), "30");
    assert.equal(nextCalled, false);
    assert.match(response.body.error, /temporarily unavailable/i);
  });
});

describe("FriendCheck backend security & workflows", () => {
  test("invalid recovery slugs are rejected before persistent rate-limit storage", async () => {
    const before = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM rate_limits WHERE key LIKE 'recovery_auth:%'",
    );

    const invalid = await apiFetch("/api/quizzes/bad/creator/session", {
      method: "POST",
      body: JSON.stringify({ recoveryCode: "FC-AAAA-BBBB-CCCC" }),
    });
    assert.equal(invalid.res.status, 400);

    const after = await pool.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM rate_limits WHERE key LIKE 'recovery_auth:%'",
    );
    assert.equal(after.rows[0]?.count, before.rows[0]?.count);
  });

  test("state-changing requests reject missing and cross-origin browser origins", async () => {
    const payload = JSON.stringify({
      title: "Origin Policy Test",
      category: "Friendship",
      creatorName: "OriginTester",
      questions: sampleQuestions(),
    });

    const missingOrigin = await fetch(`${BASE_URL}/api/quizzes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
    });
    assert.equal(missingOrigin.status, 403);

    const foreignOrigin = await fetch(`${BASE_URL}/api/quizzes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://attacker.example",
      },
      body: payload,
    });
    assert.equal(foreignOrigin.status, 403);
  });

  test("end-to-end privacy, secrecy, scoring, duration anti-tampering, leaderboard, and dashboard", async () => {
    const creatorJar = new CookieJar();
    const otherCreatorJar = new CookieJar();
    const playerJar = new CookieJar();
    const secondPlayerJar = new CookieJar();

    // 1. Create a PRIVATE quiz (default isPublic=false)
    const privateCreate = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Test Private Quiz",
          category: "Friendship",
          creatorName: "TestCreator",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(privateCreate.res.status, 201);
    const privateSlug = privateCreate.json["quiz"].slug as string;
    const privateRecovery = privateCreate.json["recoveryCode"] as string;
    createdSlugsToCleanup.push({ slug: privateSlug, jar: creatorJar });

    assert.equal(privateCreate.json["quiz"].isPublic, false);
    assert.match(privateRecovery, /^FC-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // Verify HttpOnly creator cookie flags
    const setCookies =
      (
        privateCreate.res.headers as Headers & { getSetCookie?: () => string[] }
      ).getSetCookie?.() ?? [];
    const creatorCookieHeader = setCookies.find((c) =>
      c.startsWith("fc_creator="),
    );
    assert.ok(creatorCookieHeader, "fc_creator cookie must be set");
    assert.match(creatorCookieHeader, /HttpOnly/i);
    assert.match(creatorCookieHeader, /SameSite=Lax/i);
    assert.match(creatorCookieHeader, /Path=\/api/i);

    // 2. Create a PUBLIC quiz in the same creator browser session
    const publicCreate = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Test Public Quiz",
          category: "Music",
          creatorName: "TestCreator",
          isPublic: true,
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(publicCreate.res.status, 201);
    const publicSlug = publicCreate.json["quiz"].slug as string;
    createdSlugsToCleanup.push({ slug: publicSlug, jar: creatorJar });

    // 3. Discover lists public quiz ONLY (private quiz stays hidden)
    const discoverRes = await apiFetch("/api/quizzes");
    assert.equal(discoverRes.res.status, 200);
    const discoverSlugs = (
      discoverRes.json["quizzes"] as Array<{ slug: string }>
    ).map((q) => q.slug);
    assert.ok(
      discoverSlugs.includes(publicSlug),
      "public quiz must appear in Discover",
    );
    assert.ok(
      !discoverSlugs.includes(privateSlug),
      "private quiz must NOT appear in Discover",
    );

    // SEO exposes only explicitly public, open, non-deleted quizzes.
    const sitemapResponse = await fetch(`${BASE_URL}/sitemap.xml`);
    assert.equal(sitemapResponse.status, 200);
    const sitemapXml = await sitemapResponse.text();
    assert.ok(sitemapXml.includes(`/quizzes/${publicSlug}/`));
    assert.equal(sitemapXml.includes(privateSlug), false);

    const publicSeoResponse = await fetch(`${BASE_URL}/quizzes/${publicSlug}/`);
    assert.equal(publicSeoResponse.status, 200);
    const publicSeoHtml = await publicSeoResponse.text();
    assert.ok(
      publicSeoHtml.includes("<title>Test Public Quiz | FriendCheck</title>"),
    );
    assert.ok(
      publicSeoHtml.includes(
        `rel="canonical" href="https://friendcheck.ai.studio/quizzes/${publicSlug}/"`,
      ),
    );
    assert.match(publicSeoHtml, /property="og:url"/);
    assert.equal(publicSeoHtml.includes("correctOptionIndex"), false);

    const privateSeoResponse = await fetch(
      `${BASE_URL}/quizzes/${privateSlug}/`,
    );
    assert.equal(privateSeoResponse.status, 404);
    const privateLegacyResponse = await fetch(
      `${BASE_URL}/?quiz=${privateSlug}`,
    );
    assert.equal(privateLegacyResponse.status, 200);
    const privateLegacyHtml = await privateLegacyResponse.text();
    assert.match(
      privateLegacyHtml,
      /name="robots" content="noindex, nofollow"/,
    );
    assert.equal(privateLegacyHtml.includes("Test Private Quiz"), false);

    // 4. My Quizzes shows BOTH owned quizzes for creatorJar, ZERO for otherCreatorJar
    const myRes = await apiFetch("/api/my-quizzes", {}, creatorJar);
    assert.equal(myRes.res.status, 200);
    const mySlugs = (myRes.json["quizzes"] as Array<{ slug: string }>).map(
      (q) => q.slug,
    );
    assert.ok(mySlugs.includes(privateSlug));
    assert.ok(mySlugs.includes(publicSlug));

    const otherMyRes = await apiFetch("/api/my-quizzes", {}, otherCreatorJar);
    assert.equal(otherMyRes.res.status, 200);
    assert.equal((otherMyRes.json["quizzes"] as unknown[]).length, 0);

    // 5. Public quiz endpoint NEVER leaks answer keys, notes, or recovery hashes
    const pubFetch = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      {},
      playerJar,
    );
    assert.equal(pubFetch.res.status, 200);
    const rawBody = JSON.stringify(pubFetch.json);
    assert.equal(rawBody.includes("correctOptionIndex"), false);
    assert.equal(rawBody.includes("recoveryCodeHash"), false);
    assert.equal(rawBody.includes("scrypt:"), false);
    assert.equal(rawBody.includes("Chai beats everything"), false);
    assert.equal(rawBody.includes('"note"'), false);

    // 6. Unauthorized browser cannot access creator dashboard, details, PATCH, or DELETE
    const forgedJar = new CookieJar();
    forgedJar.rawSet("fc_creator", "forged-token-value-1234567890");
    assert.equal(
      (
        await apiFetch(
          `/api/quizzes/${privateSlug}/dashboard`,
          {},
          otherCreatorJar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (await apiFetch(`/api/quizzes/${privateSlug}/creator`, {}, forgedJar)).res
        .status,
      401,
    );
    assert.equal(
      (
        await apiFetch(
          `/api/quizzes/${privateSlug}`,
          { method: "PATCH", body: JSON.stringify({ title: "Hacked" }) },
          otherCreatorJar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (
        await apiFetch(
          `/api/quizzes/${privateSlug}`,
          { method: "DELETE" },
          otherCreatorJar,
        )
      ).res.status,
      401,
    );

    const questions = pubFetch.json["quiz"].questions as Array<{ id: string }>;

    // 7. Submitting WITHOUT starting play session returns 400
    const noPlaySubmit = await apiFetch(
      `/api/quizzes/${privateSlug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "Cheater",
          answers: questions.map((q) => ({
            questionId: q.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(noPlaySubmit.res.status, 400);

    // 8. Start play session, then reject spoofed durationSeconds field (strict Zod schema)
    const playStart = await apiFetch(
      `/api/quizzes/${privateSlug}/play`,
      { method: "POST" },
      playerJar,
    );
    assert.equal(playStart.res.status, 200);
    assert.equal(playStart.json["alreadySubmitted"], false);

    const spoofDuration = await apiFetch(
      `/api/quizzes/${privateSlug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "SpeedHacker",
          durationSeconds: 1,
          answers: questions.map((q) => ({
            questionId: q.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(spoofDuration.res.status, 400);

    // Wait >1s so server-calculated duration is genuinely >= 1s
    await new Promise((r) => setTimeout(r, 1100));

    // 9. Valid submission scored strictly server-side (2/3 correct -> 67%)
    const submitRes = await apiFetch(
      `/api/quizzes/${privateSlug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "Riya",
          answers: [
            { questionId: questions[0].id, selectedOptionIndex: 0 }, // correct
            { questionId: questions[1].id, selectedOptionIndex: 1 }, // correct
            { questionId: questions[2].id, selectedOptionIndex: 0 }, // wrong (2 is correct)
          ],
        }),
      },
      playerJar,
    );
    assert.equal(submitRes.res.status, 201);
    assert.equal(submitRes.json["result"].score, 2);
    assert.equal(submitRes.json["result"].totalQuestions, 3);
    assert.equal(submitRes.json["result"].percentage, 67);
    assert.ok(submitRes.json["result"].durationSeconds >= 1);
    assert.equal(
      submitRes.json["result"].breakdown[0].note,
      "Chai beats everything on Sunday.",
    );

    // 10. Duplicate submission rejected with 409
    const dupRes = await apiFetch(
      `/api/quizzes/${privateSlug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "Riya Again",
          answers: questions.map((q) => ({
            questionId: q.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(dupRes.res.status, 409);

    // 11. Participant own-result isolation
    const myResult = await apiFetch(
      `/api/quizzes/${privateSlug}/my-result`,
      {},
      playerJar,
    );
    assert.equal(myResult.res.status, 200);
    assert.equal(myResult.json["result"].playerName, "Riya");
    const strangerResult = await apiFetch(
      `/api/quizzes/${privateSlug}/my-result`,
      {},
      secondPlayerJar,
    );
    assert.equal(strangerResult.res.status, 404);

    // 12. Public leaderboard excludes individual answers
    const lbRes = await apiFetch(`/api/quizzes/${privateSlug}/leaderboard`);
    assert.equal(lbRes.res.status, 200);
    assert.equal((lbRes.json["entries"] as unknown[]).length, 1);
    assert.equal(
      JSON.stringify(lbRes.json).includes("selectedOptionIndex"),
      false,
    );
    assert.equal(JSON.stringify(lbRes.json).includes("answers"), false);

    // 13. Locked quiz: presentation edit allowed, question edit blocked with 409
    const editTitle = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      {
        method: "PATCH",
        body: JSON.stringify({ title: "Test Private Quiz Renamed" }),
      },
      creatorJar,
    );
    assert.equal(editTitle.res.status, 200);
    assert.equal(editTitle.json["quiz"].title, "Test Private Quiz Renamed");

    const editQuestions = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      {
        method: "PATCH",
        body: JSON.stringify({ questions: sampleQuestions() }),
      },
      creatorJar,
    );
    assert.equal(editQuestions.res.status, 409);

    // 14. Close quiz -> blocks new play/attempts with 403; reopen restores
    const closeRes = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      { method: "PATCH", body: JSON.stringify({ isClosed: true }) },
      creatorJar,
    );
    assert.equal(closeRes.res.status, 200);
    assert.equal(closeRes.json["quiz"].isClosed, true);

    const closedPlay = await apiFetch(
      `/api/quizzes/${privateSlug}/play`,
      { method: "POST" },
      secondPlayerJar,
    );
    assert.equal(closedPlay.res.status, 403);

    const reopenRes = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      { method: "PATCH", body: JSON.stringify({ isClosed: false }) },
      creatorJar,
    );
    assert.equal(reopenRes.res.status, 200);

    // 15. Creator dashboard returns full stats, leaderboard, and participant answers
    const dashRes = await apiFetch(
      `/api/quizzes/${privateSlug}/dashboard`,
      {},
      creatorJar,
    );
    assert.equal(dashRes.res.status, 200);
    assert.equal(dashRes.json["stats"].totalSubmissions, 1);
    assert.equal(dashRes.json["participants"][0].playerName, "Riya");
    assert.equal(dashRes.json["participants"][0].answers.length, 3);

    // 16. Soft delete hides quiz everywhere
    const delRes = await apiFetch(
      `/api/quizzes/${privateSlug}`,
      { method: "DELETE" },
      creatorJar,
    );
    assert.equal(delRes.res.status, 200);
    assert.equal(
      (await apiFetch(`/api/quizzes/${privateSlug}`)).res.status,
      404,
    );
    const myAfterDel = await apiFetch("/api/my-quizzes", {}, creatorJar);
    assert.ok(
      !(myAfterDel.json["quizzes"] as Array<{ slug: string }>).some(
        (q) => q.slug === privateSlug,
      ),
    );
  });

  test("creator dashboard aggregates all submissions and paginates participant answers", async () => {
    const creatorJar = new CookieJar();
    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Dashboard Pagination Test",
          category: "Friendship",
          creatorName: "DashboardTester",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    createdSlugsToCleanup.push({ slug, jar: creatorJar });

    const publicQuiz = await apiFetch(`/api/quizzes/${slug}`);
    assert.equal(publicQuiz.res.status, 200);
    const questions = publicQuiz.json["quiz"].questions as Array<{
      id: string;
    }>;

    // Use a distinct simulated client address per participant so this fixture
    // exercises dashboard scale without exhausting the per-IP request limits.
    for (let i = 0; i < 101; i += 1) {
      const playerJar = new CookieJar();
      const headers = { "X-Forwarded-For": `198.51.100.${i + 1}` };
      const started = await apiFetch(
        `/api/quizzes/${slug}/play`,
        { method: "POST", headers },
        playerJar,
      );
      assert.equal(
        started.res.status,
        200,
        `participant ${i + 1} could not start`,
      );

      const answers = questions.map((question, index) => ({
        questionId: question.id,
        selectedOptionIndex: i === 100 ? [0, 1, 2][index] : [1, 0, 0][index],
      }));
      const submitted = await apiFetch(
        `/api/quizzes/${slug}/attempts`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ playerName: `Participant ${i + 1}`, answers }),
        },
        playerJar,
      );
      assert.equal(
        submitted.res.status,
        201,
        `participant ${i + 1} could not submit`,
      );
    }

    const firstPage = await apiFetch(
      `/api/quizzes/${slug}/dashboard?page=1`,
      {},
      creatorJar,
    );
    assert.equal(firstPage.res.status, 200);
    assert.equal(firstPage.json["stats"].totalSubmissions, 101);
    assert.equal(firstPage.json["stats"].averagePercentage, 1);
    assert.equal(firstPage.json["stats"].highestScore, 3);
    assert.equal(firstPage.json["leaderboard"][0].score, 3);
    assert.equal(firstPage.json["participants"].length, 25);
    assert.equal(
      firstPage.json["participantPagination"].totalParticipants,
      101,
    );
    assert.equal(firstPage.json["participantPagination"].totalPages, 5);

    const lastPage = await apiFetch(
      `/api/quizzes/${slug}/dashboard?page=5`,
      {},
      creatorJar,
    );
    assert.equal(lastPage.res.status, 200);
    assert.equal(lastPage.json["participants"].length, 1);
    assert.equal(lastPage.json["participantPagination"].page, 5);

    const outOfRange = await apiFetch(
      `/api/quizzes/${slug}/dashboard?page=999`,
      {},
      creatorJar,
    );
    assert.equal(outOfRange.res.status, 200);
    assert.equal(outOfRange.json["participants"].length, 1);
    assert.equal(outOfRange.json["participantPagination"].page, 5);
  });

  test("concurrent first submission and question edit serialize cleanly", async () => {
    const creatorJar = new CookieJar();
    const playerJar = new CookieJar();

    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Concurrency Test Quiz",
          category: "Habits",
          creatorName: "RaceTester",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    createdSlugsToCleanup.push({ slug, jar: creatorJar });

    const pub = await apiFetch(`/api/quizzes/${slug}`, {}, playerJar);
    const questions = pub.json["quiz"].questions as Array<{ id: string }>;
    await apiFetch(`/api/quizzes/${slug}/play`, { method: "POST" }, playerJar);

    const [attemptOutcome, editOutcome] = await Promise.all([
      apiFetch(
        `/api/quizzes/${slug}/attempts`,
        {
          method: "POST",
          body: JSON.stringify({
            playerName: "ConcurrentPlayer",
            answers: questions.map((q) => ({
              questionId: q.id,
              selectedOptionIndex: 0,
            })),
          }),
        },
        playerJar,
      ),
      apiFetch(
        `/api/quizzes/${slug}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            questions: [
              {
                prompt: "Changed prompt?",
                options: ["Yes", "No"],
                correctOptionIndex: 1,
              },
            ],
          }),
        },
        creatorJar,
      ),
    ]);

    const afterState = await apiFetch(
      `/api/quizzes/${slug}/creator`,
      {},
      creatorJar,
    );
    assert.equal(afterState.res.status, 200);
    assert.equal(afterState.json["quiz"].isLocked, true);
    assert.equal(afterState.json["quiz"].submissionCount, 1);

    // Either attempt succeeded and edit got 409, or edit completed before attempt scored (400 stale IDs)
    if (attemptOutcome.res.status === 201) {
      assert.equal(editOutcome.res.status, 409);
      assert.equal(afterState.json["quiz"].questions.length, 3);
    } else {
      assert.equal(editOutcome.res.status, 200);
      assert.equal(attemptOutcome.res.status, 400);
    }
  });

  test("recovery code brute-force lockout triggers 429 and blocks even valid code", async () => {
    const creatorJar = new CookieJar();
    const attackerJar = new CookieJar();

    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Lockout Test Quiz",
          category: "Food",
          creatorName: "Defender",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    const validCode = created.json["recoveryCode"] as string;
    createdSlugsToCleanup.push({ slug, jar: creatorJar });

    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const attempt = await apiFetch(
        `/api/quizzes/${slug}/creator/session`,
        {
          method: "POST",
          body: JSON.stringify({ recoveryCode: `FC-AAAA-BBBB-000${i}` }),
        },
        attackerJar,
      );
      statuses.push(attempt.res.status);
    }
    assert.deepEqual(statuses.slice(0, 4), [401, 401, 401, 401]);
    assert.equal(statuses[4], 429);

    // Valid code must still be rejected during lockout
    const lockedOut = await apiFetch(
      `/api/quizzes/${slug}/creator/session`,
      {
        method: "POST",
        body: JSON.stringify({ recoveryCode: validCode }),
      },
      attackerJar,
    );
    assert.equal(lockedOut.res.status, 429);
  });

  test("spoofed leftmost X-Forwarded-For cannot bypass persistent rate limiter", async () => {
    const uniqueSlug = `ratelimit_${Date.now()}`;
    const statuses: number[] = [];
    for (let i = 0; i < 14; i += 1) {
      const { res } = await apiFetch(
        `/api/quizzes/${uniqueSlug}/creator/session`,
        {
          method: "POST",
          headers: {
            // Simulate a proxy appending real client IP 198.51.100.77 after a spoofed leftmost value
            "X-Forwarded-For": `203.0.113.${i}, 198.51.100.77`,
          },
          body: JSON.stringify({ recoveryCode: "FC-TEST-TEST-TEST" }),
        },
      );
      statuses.push(res.status);
    }
    assert.ok(
      statuses.includes(429),
      `expected 429 in statuses, got ${statuses.join(",")}`,
    );
  });

  test("malformed JSON, oversized question lists, and unknown API routes return safe JSON", async () => {
    const badJson = await fetch(`${BASE_URL}/api/quizzes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: new URL(BASE_URL).origin,
      },
      body: '{"broken": ',
    });
    assert.equal(badJson.status, 400);
    const badJsonText = await badJson.text();
    assert.equal(badJsonText.includes("at "), false);

    const tooMany = await apiFetch("/api/quizzes", {
      method: "POST",
      body: JSON.stringify({
        title: "Too many Qs",
        category: "Friendship",
        creatorName: "Tester",
        questions: Array.from({ length: 11 }, (_, i) => ({
          prompt: `Q${i + 1}`,
          options: ["A", "B"],
          correctOptionIndex: 0,
        })),
      }),
    });
    assert.equal(tooMany.res.status, 400);

    const missingApi = await apiFetch("/api/does-not-exist");
    assert.equal(missingApi.res.status, 404);
    assert.equal(missingApi.json["error"], "API endpoint not found.");
  });

  test("deleted quizzes can be restored with the original code only inside 30 days", async () => {
    const creatorJar = new CookieJar();
    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Recoverable Quiz",
          category: "Friendship",
          creatorName: "Recovery Tester",
          isPublic: true,
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    const recoveryCode = created.json["recoveryCode"] as string;

    const deleted = await apiFetch(
      `/api/quizzes/${slug}`,
      { method: "DELETE" },
      creatorJar,
    );
    assert.equal(deleted.res.status, 200);
    assert.equal((await apiFetch(`/api/quizzes/${slug}`)).res.status, 404);

    const wrongCode = await apiFetch(
      `/api/quizzes/${slug}/restore`,
      {
        method: "POST",
        body: JSON.stringify({ recoveryCode: "FC-AAAA-BBBB-CCCC" }),
      },
      new CookieJar(),
    );
    assert.equal(wrongCode.res.status, 401);

    const restored = await apiFetch(
      `/api/quizzes/${slug}/restore`,
      { method: "POST", body: JSON.stringify({ recoveryCode }) },
      creatorJar,
    );
    assert.equal(restored.res.status, 200);
    assert.equal(restored.json["restored"], true);

    const dashboard = await apiFetch(
      `/api/quizzes/${slug}/dashboard`,
      {},
      creatorJar,
    );
    assert.equal(dashboard.res.status, 200);
    assert.equal(dashboard.json["quiz"].isPublic, false);
    assert.equal(dashboard.json["quiz"].isClosed, true);
    const listed = await apiFetch("/api/quizzes");
    assert.equal(
      (listed.json["quizzes"] as Array<{ slug: string }>).some(
        (quiz) => quiz.slug === slug,
      ),
      false,
    );

    createdSlugsToCleanup.push({ slug, jar: creatorJar });
  });

  test("expired deleted quizzes cannot be restored and are permanently purged with child records", async () => {
    const creatorJar = new CookieJar();
    const playerJar = new CookieJar();
    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Expired Quiz",
          category: "Friendship",
          creatorName: "Expiry Tester",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    const recoveryCode = created.json["recoveryCode"] as string;
    const quizId = created.json["quiz"].id as string;
    const publicQuiz = await apiFetch(`/api/quizzes/${slug}`, {}, playerJar);
    const questions = publicQuiz.json["quiz"].questions as Array<{
      id: string;
    }>;
    assert.equal(publicQuiz.res.status, 200);
    await apiFetch(`/api/quizzes/${slug}/play`, { method: "POST" }, playerJar);
    const submitted = await apiFetch(
      `/api/quizzes/${slug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "Expiry Participant",
          answers: questions.map((question) => ({
            questionId: question.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(submitted.res.status, 201);
    const deleted = await apiFetch(
      `/api/quizzes/${slug}`,
      { method: "DELETE" },
      creatorJar,
    );
    assert.equal(deleted.res.status, 200);

    await pool.query(
      "UPDATE quizzes SET deleted_at = NOW() - INTERVAL '31 days' WHERE slug = $1",
      [slug],
    );
    const restore = await apiFetch(
      `/api/quizzes/${slug}/restore`,
      { method: "POST", body: JSON.stringify({ recoveryCode }) },
      creatorJar,
    );
    assert.equal(restore.res.status, 404);

    await purgeExpiredDeletedQuizzes();
    const remaining = await pool.query(
      "SELECT id FROM quizzes WHERE slug = $1",
      [slug],
    );
    const childRows = await pool.query(
      "SELECT (SELECT COUNT(*) FROM quiz_questions WHERE quiz_id = $1)::int AS questions, (SELECT COUNT(*) FROM attempts WHERE quiz_id = $1)::int AS attempts, (SELECT COUNT(*) FROM play_sessions WHERE quiz_id = $1)::int AS play_sessions, (SELECT COUNT(*) FROM creator_sessions WHERE quiz_id = $1)::int AS creator_sessions, (SELECT COUNT(*) FROM attempt_answers aa INNER JOIN attempts a ON a.id = aa.attempt_id WHERE a.quiz_id = $1)::int AS attempt_answers",
      [quizId],
    );
    assert.equal(remaining.rowCount, 0);
    assert.equal(childRows.rows[0]?.questions, 0);
    assert.equal(childRows.rows[0]?.attempts, 0);
    assert.equal(childRows.rows[0]?.play_sessions, 0);
    assert.equal(childRows.rows[0]?.creator_sessions, 0);
    assert.equal(childRows.rows[0]?.attempt_answers, 0);
  });

  test("server rejects abusive quiz text and participant nicknames without blocking normal wording", async () => {
    const abusiveCreate = await apiFetch("/api/quizzes", {
      method: "POST",
      body: JSON.stringify({
        title: "Fuuuuuck this quiz",
        category: "Friendship",
        creatorName: "Normal Creator",
        questions: sampleQuestions(),
      }),
    });
    assert.equal(abusiveCreate.res.status, 400);
    assert.match(String(abusiveCreate.json["error"]), /abusive|threatening/i);

    const abusiveQuestions = sampleQuestions();
    abusiveQuestions[0]!.prompt = "You are an asshole";
    const abusiveQuestionCreate = await apiFetch("/api/quizzes", {
      method: "POST",
      body: JSON.stringify({
        title: "A normal quiz",
        category: "Friendship",
        creatorName: "Normal Creator",
        questions: abusiveQuestions,
      }),
    });
    assert.equal(abusiveQuestionCreate.res.status, 400);

    const creatorJar = new CookieJar();
    const created = await apiFetch(
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Weekend chai and music",
          description: "A friendly quiz about favourite things",
          category: "Friendship",
          creatorName: "Normal Creator",
          questions: sampleQuestions(),
        }),
      },
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    createdSlugsToCleanup.push({ slug, jar: creatorJar });

    const playerJar = new CookieJar();
    const publicQuiz = await apiFetch(`/api/quizzes/${slug}`, {}, playerJar);
    const questions = publicQuiz.json["quiz"].questions as Array<{
      id: string;
    }>;
    await apiFetch(`/api/quizzes/${slug}/play`, { method: "POST" }, playerJar);
    const abusiveNickname = await apiFetch(
      `/api/quizzes/${slug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "kill yourself",
          answers: questions.map((question) => ({
            questionId: question.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(abusiveNickname.res.status, 400);
    assert.match(
      String(abusiveNickname.json["error"]),
      /nickname|abusive|threatening/i,
    );

    const impersonatingNickname = await apiFetch(
      `/api/quizzes/${slug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "FriendCheck\u200B Support",
          answers: questions.map((question) => ({
            questionId: question.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      playerJar,
    );
    assert.equal(impersonatingNickname.res.status, 400);
  });
});
