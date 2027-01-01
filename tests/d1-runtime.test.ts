import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../src/worker/env.ts";
import { onRequestGet as healthGet } from "../functions/api/health.ts";
import { onRequestGet as healthDbGet } from "../functions/api/health/db.ts";
import {
  onRequestGet as listQuizzesGet,
  onRequestPost as createQuizPost,
} from "../functions/api/quizzes/index.ts";
import { onRequestGet as myQuizzesGet } from "../functions/api/my-quizzes/index.ts";
import {
  onRequestDelete as deleteQuizDelete,
  onRequestGet as getQuizGet,
  onRequestPatch as updateQuizPatch,
} from "../functions/api/quizzes/[slug]/index.ts";
import { onRequestGet as leaderboardGet } from "../functions/api/quizzes/[slug]/leaderboard.ts";
import { onRequestPost as playPost } from "../functions/api/quizzes/[slug]/play.ts";
import { onRequestPost as attemptsPost } from "../functions/api/quizzes/[slug]/attempts.ts";
import { onRequestGet as myResultGet } from "../functions/api/quizzes/[slug]/my-result.ts";
import { onRequestPost as restorePost } from "../functions/api/quizzes/[slug]/restore.ts";
import { onRequestGet as creatorGet } from "../functions/api/quizzes/[slug]/creator/index.ts";
import { onRequestPost as creatorSessionPost } from "../functions/api/quizzes/[slug]/creator/session.ts";
import { onRequestGet as dashboardGet } from "../functions/api/quizzes/[slug]/dashboard.ts";
import { onRequestGet as sitemapGet } from "../functions/sitemap.xml.ts";
import { onRequestGet as quizSeoGet } from "../functions/quizzes/[slug]/index.ts";
import { onRequest as catchallGet } from "../functions/api/[[catchall]].ts";
import { purgeExpiredDeletedQuizzes } from "../src/worker/quizService.ts";
import { onRequestPost as supportReportPost } from "../functions/api/support/reports.ts";
import { onRequestGet as supportAdminGet } from "../functions/api/support/admin/reports.ts";
import {
  onRequestDelete as supportAdminDelete,
  onRequestPatch as supportAdminPatch,
} from "../functions/api/support/admin/reports/[reportId].ts";

class SqliteD1PreparedStatement {
  private sqlite: DatabaseSync;
  private sql: string;
  private params: unknown[];

  constructor(sqlite: DatabaseSync, sql: string, params: unknown[] = []) {
    this.sqlite = sqlite;
    this.sql = sql;
    this.params = params;
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteD1PreparedStatement(
      this.sqlite,
      this.sql,
      values,
    ) as unknown as D1PreparedStatement;
  }

  private normalizeSqlAndParams(): { sql: string; params: unknown[] } {
    // Convert Cloudflare D1 positional parameters (?1, ?2) to standard SQLite bindings
    // preserving exact order & repeated placeholders using named parameters.
    const namedParams: Record<string, unknown> = {};
    const converted = this.sql.replace(/\?(\d+)/g, (_match, rawIdx) => {
      const idx = Number(rawIdx) - 1;
      const key = `$p${rawIdx}`;
      namedParams[key] = this.params[idx] ?? null;
      return key;
    });
    if (Object.keys(namedParams).length > 0) {
      return { sql: converted, params: [namedParams] };
    }
    return {
      sql: this.sql,
      params: this.params.map((value) => (value === undefined ? null : value)),
    };
  }

  async first<T = unknown>(): Promise<T | null> {
    const { sql, params } = this.normalizeSqlAndParams();
    const stmt = this.sqlite.prepare(sql);
    const row = (
      params.length === 1 &&
      params[0] &&
      typeof params[0] === "object" &&
      !Array.isArray(params[0])
        ? stmt.get(params[0] as Record<string, any>)
        : stmt.get(...(params as any[]))
    ) as T | undefined;
    return row ?? null;
  }

  async all<T = unknown>(): Promise<{
    results: T[];
    success: true;
    meta: Record<string, unknown>;
  }> {
    const { sql, params } = this.normalizeSqlAndParams();
    const stmt = this.sqlite.prepare(sql);
    const rows = (
      params.length === 1 &&
      params[0] &&
      typeof params[0] === "object" &&
      !Array.isArray(params[0])
        ? stmt.all(params[0] as Record<string, any>)
        : stmt.all(...(params as any[]))
    ) as T[];
    return { results: rows, success: true, meta: { changes: 0 } };
  }

  async run(): Promise<{
    success: true;
    meta: { changes: number; last_row_id: number };
  }> {
    const { sql, params } = this.normalizeSqlAndParams();
    const stmt = this.sqlite.prepare(sql);
    const isReturning = /\bRETURNING\b/i.test(sql);
    const info =
      params.length === 1 &&
      params[0] &&
      typeof params[0] === "object" &&
      !Array.isArray(params[0])
        ? isReturning
          ? {
              changes: stmt.all(params[0] as Record<string, any>).length,
              lastInsertRowid: 0,
            }
          : stmt.run(params[0] as Record<string, any>)
        : isReturning
          ? {
              changes: stmt.all(...(params as any[])).length,
              lastInsertRowid: 0,
            }
          : stmt.run(...(params as any[]));
    return {
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }

  // Used internally by D1 batch implementation
  execSync(): { results: unknown[]; meta: { changes: number } } {
    const { sql, params } = this.normalizeSqlAndParams();
    const stmt = this.sqlite.prepare(sql);
    const isSelect = /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
    const hasNamed =
      params.length === 1 &&
      params[0] &&
      typeof params[0] === "object" &&
      !Array.isArray(params[0]);
    if (isSelect) {
      const results = hasNamed
        ? stmt.all(params[0] as Record<string, any>)
        : stmt.all(...(params as any[]));
      return { results, meta: { changes: results.length } };
    }
    const info = hasNamed
      ? stmt.run(params[0] as Record<string, any>)
      : stmt.run(...(params as any[]));
    return { results: [], meta: { changes: Number(info.changes ?? 0) } };
  }
}

function createSqliteD1(sqlite: DatabaseSync): D1Database {
  sqlite.exec("PRAGMA foreign_keys = ON;");
  return {
    prepare(sql: string) {
      return new SqliteD1PreparedStatement(
        sqlite,
        sql,
      ) as unknown as D1PreparedStatement;
    },
    async batch(statements: D1PreparedStatement[]) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const out = [];
        for (const stmt of statements) {
          const result = (
            stmt as unknown as SqliteD1PreparedStatement
          ).execSync();
          out.push({ success: true, ...result });
        }
        sqlite.exec("COMMIT");
        return out as any;
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  } as unknown as D1Database;
}

class Jar {
  private map = new Map<string, string>();
  capture(res: Response) {
    const raw =
      typeof (res.headers as any).getSetCookie === "function"
        ? ((res.headers as any).getSetCookie() as string[])
        : [];
    for (const entry of raw) {
      const pair = entry.split(";")[0] ?? "";
      const eq = pair.indexOf("=");
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v || /max-age=0/i.test(entry)) this.map.delete(k);
      else this.map.set(k, v);
    }
  }
  header() {
    return Array.from(this.map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

function createHarness(includeSpaceMigration = true) {
  const sqlite = new DatabaseSync(":memory:");
  const migrationSql = readFileSync(
    path.resolve(process.cwd(), "migrations/0001_initial.sql"),
    "utf8",
  );
  sqlite.exec(migrationSql);
  if (includeSpaceMigration) {
    const spaceMigrationSql = readFileSync(
      path.resolve(process.cwd(), "migrations/0002_creator_spaces.sql"),
      "utf8",
    );
    sqlite.exec(spaceMigrationSql);
    const pairingMigrationSql = readFileSync(
      path.resolve(
        process.cwd(),
        "migrations/0003_creator_space_pairing_integrity.sql",
      ),
      "utf8",
    );
    sqlite.exec(pairingMigrationSql);
    const personalHistoryMigrationSql = readFileSync(
      path.resolve(
        process.cwd(),
        "migrations/0004_creator_space_personal_history.sql",
      ),
      "utf8",
    );
    sqlite.exec(personalHistoryMigrationSql);
    const supportMigrationSql = readFileSync(
      path.resolve(process.cwd(), "migrations/0005_support_reports.sql"),
      "utf8",
    );
    sqlite.exec(supportMigrationSql);
    const backupRestoreMigrationSql = readFileSync(
      path.resolve(
        process.cwd(),
        "migrations/0006_creator_space_backup_restore.sql",
      ),
      "utf8",
    );
    sqlite.exec(backupRestoreMigrationSql);
  }

  const indexHtml = readFileSync(
    path.resolve(process.cwd(), "dist/index.html"),
    "utf8",
  );
  const env: Env = {
    DB: createSqliteD1(sqlite),
    ASSETS: {
      fetch: async () =>
        new Response(indexHtml, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    } as unknown as Fetcher,
    ENVIRONMENT: "development",
    SITE_ORIGIN: "https://friendcheck.devdas74.com",
    TURNSTILE_REQUIRED: "false",
  };

  async function call(
    handler: PagesFunction<Env>,
    urlPath: string,
    init: RequestInit = {},
    params: Record<string, string> = {},
    jar?: Jar,
  ) {
    const origin = "http://127.0.0.1:3000";
    const headers = new Headers(init.headers);
    if (typeof init.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const method = (init.method ?? "GET").toUpperCase();
    if (
      !["GET", "HEAD", "OPTIONS"].includes(method) &&
      !headers.has("Origin")
    ) {
      headers.set("Origin", origin);
    }
    if (jar) {
      const c = jar.header();
      if (c) headers.set("Cookie", c);
    }
    const request = new Request(`${origin}${urlPath}`, { ...init, headers });
    const context = {
      request,
      env,
      params,
      waitUntil: (p: Promise<unknown>) => {
        void p.catch(() => {});
      },
      passThroughOnException: () => {},
      next: async () => new Response("not found", { status: 404 }),
      data: {},
      functionPath: urlPath,
    } as unknown as EventContext<Env, any, unknown>;

    const res = await handler(context);
    if (jar) jar.capture(res);
    const text = await res.text();
    let json: Record<string, any> = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    return { res, text, json };
  }

  return { sqlite, env, call };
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

describe("Pages Functions + SQLite migration runtime verification", () => {
  test("migrations/0001_initial.sql creates all 7 tables, 14 indexes, and 5 triggers cleanly", () => {
    const { sqlite } = createHarness(false);
    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    assert.deepEqual(
      tables.map((t) => t.name),
      [
        "attempt_answers",
        "attempts",
        "creator_sessions",
        "play_sessions",
        "quiz_questions",
        "quizzes",
        "rate_limits",
      ],
    );
    const triggers = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    assert.deepEqual(
      triggers.map((t) => t.name),
      [
        "attempts_require_open_quiz",
        "attempts_require_play_session",
        "quiz_questions_lock_delete",
        "quiz_questions_lock_insert",
        "quiz_questions_lock_update",
      ],
    );
    const indexes = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL",
      )
      .all() as Array<{ name: string }>;
    assert.ok(
      indexes.length >= 14,
      `expected >= 14 indexes, got ${indexes.length}`,
    );
  });

  test("full creator, participant, SEO, trigger, race, lockout, pagination, and 30-day restore/purge lifecycle", async () => {
    const { sqlite, env, call } = createHarness();

    // Health checks & 404 catchall
    assert.equal((await call(healthGet, "/api/health")).res.status, 200);
    const dbHealth = await call(healthDbGet, "/api/health/db");
    assert.equal(dbHealth.res.status, 200);
    assert.equal(dbHealth.json["database"], "d1");
    assert.equal((await call(catchallGet, "/api/nope")).res.status, 404);

    // Invalid slug rejected before rate limit
    const invalidSlug = await call(
      creatorSessionPost,
      "/api/quizzes/bad/creator/session",
      {
        method: "POST",
        body: JSON.stringify({ recoveryCode: "FC-AAAA-BBBB-CCCC" }),
      },
      { slug: "bad" },
    );
    assert.equal(invalidSlug.res.status, 400);
    assert.equal(
      (
        sqlite.prepare("SELECT COUNT(*) AS c FROM rate_limits").get() as {
          c: number;
        }
      ).c,
      0,
    );

    // Create private + public quiz
    const creatorJar = new Jar();
    const otherJar = new Jar();
    const playerJar = new Jar();

    const priv = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Private Chai Quiz",
          category: "Friendship",
          creatorName: "Maya",
          questions: sampleQuestions(),
        }),
      },
      {},
      creatorJar,
    );
    assert.equal(priv.res.status, 201);
    const privSlug = priv.json["quiz"].slug as string;
    const privId = priv.json["quiz"].id as string;
    const recoveryCode = priv.json["recoveryCode"] as string;
    assert.match(
      recoveryCode,
      /^FC-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{4}$/,
    );

    const pubCreate = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Public Music Quiz",
          category: "Music",
          creatorName: "Maya",
          isPublic: true,
          questions: sampleQuestions(),
        }),
      },
      {},
      creatorJar,
    );
    assert.equal(pubCreate.res.status, 201);
    const pubSlug = pubCreate.json["quiz"].slug as string;

    // Discover & sitemap include public only
    const discover = await call(listQuizzesGet, "/api/quizzes");
    const discoverSlugs = (
      discover.json["quizzes"] as Array<{ slug: string }>
    ).map((q) => q.slug);
    assert.ok(discoverSlugs.includes(pubSlug));
    assert.ok(!discoverSlugs.includes(privSlug));

    const sitemap = await call(sitemapGet, "/sitemap.xml");
    assert.equal(sitemap.res.status, 200);
    assert.ok(sitemap.text.includes(`/quizzes/${pubSlug}/`));
    assert.ok(!sitemap.text.includes(privSlug));

    // Dynamic SEO routes
    const pubSeo = await call(
      quizSeoGet,
      `/quizzes/${pubSlug}/`,
      {},
      { slug: pubSlug },
    );
    assert.equal(pubSeo.res.status, 200);
    assert.ok(
      pubSeo.text.includes("<title>Public Music Quiz | FriendCheck</title>"),
    );
    const privSeo = await call(
      quizSeoGet,
      `/quizzes/${privSlug}/`,
      {},
      { slug: privSlug },
    );
    assert.equal(privSeo.res.status, 404);
    assert.equal(privSeo.res.headers.get("X-Robots-Tag"), "noindex, nofollow");

    // Ownership isolation
    assert.equal(
      (await call(myQuizzesGet, "/api/my-quizzes", {}, {}, creatorJar)).json[
        "quizzes"
      ].length,
      2,
    );
    assert.equal(
      (await call(myQuizzesGet, "/api/my-quizzes", {}, {}, otherJar)).json[
        "quizzes"
      ].length,
      0,
    );
    assert.equal(
      (
        await call(
          dashboardGet,
          `/api/quizzes/${privSlug}/dashboard`,
          {},
          { slug: privSlug },
          otherJar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (
        await call(
          creatorGet,
          `/api/quizzes/${privSlug}/creator`,
          {},
          { slug: privSlug },
          otherJar,
        )
      ).res.status,
      401,
    );

    // Secrecy on public fetch
    const pubFetch = await call(
      getQuizGet,
      `/api/quizzes/${privSlug}`,
      {},
      { slug: privSlug },
      playerJar,
    );
    assert.equal(pubFetch.res.status, 200);
    assert.equal(pubFetch.text.includes("correctOptionIndex"), false);
    assert.equal(pubFetch.text.includes("pbkdf2-sha256"), false);
    assert.equal(pubFetch.text.includes("Chai beats everything"), false);
    const questions = pubFetch.json["quiz"].questions as Array<{ id: string }>;

    // Start play + spoofed durationSeconds rejected
    assert.equal(
      (
        await call(
          playPost,
          `/api/quizzes/${privSlug}/play`,
          { method: "POST" },
          { slug: privSlug },
          playerJar,
        )
      ).res.status,
      200,
    );
    assert.equal(
      (
        await call(
          attemptsPost,
          `/api/quizzes/${privSlug}/attempts`,
          {
            method: "POST",
            body: JSON.stringify({
              playerName: "Speed",
              durationSeconds: 1,
              answers: questions.map((q) => ({
                questionId: q.id,
                selectedOptionIndex: 0,
              })),
            }),
          },
          { slug: privSlug },
          playerJar,
        )
      ).res.status,
      400,
    );

    // Simultaneous double submission race: exactly one 201 and one 409
    const attemptBody = JSON.stringify({
      playerName: "Riya",
      answers: [
        { questionId: questions[0].id, selectedOptionIndex: 0 },
        { questionId: questions[1].id, selectedOptionIndex: 1 },
        { questionId: questions[2].id, selectedOptionIndex: 0 },
      ],
    });
    const [r1, r2] = await Promise.all([
      call(
        attemptsPost,
        `/api/quizzes/${privSlug}/attempts`,
        { method: "POST", body: attemptBody },
        { slug: privSlug },
        playerJar,
      ),
      call(
        attemptsPost,
        `/api/quizzes/${privSlug}/attempts`,
        { method: "POST", body: attemptBody },
        { slug: privSlug },
        playerJar,
      ),
    ]);
    assert.deepEqual([r1.res.status, r2.res.status].sort(), [201, 409]);
    const winner = r1.res.status === 201 ? r1 : r2;
    assert.equal(winner.json["result"].score, 2);
    assert.equal(winner.json["result"].percentage, 67);
    assert.equal(winner.json["result"].durationSeconds >= 1, true);

    // Trigger prevents direct question mutation after lock
    assert.throws(
      () =>
        sqlite
          .prepare(
            "INSERT INTO quiz_questions (id, quiz_id, position, prompt, options, correct_option_index) VALUES ('q-bad', ?, 99, 'Injected', '[\"A\",\"B\"]', 0)",
          )
          .run(privId),
      /QUIZ_LOCKED/,
    );

    // Own result + leaderboard isolation
    assert.equal(
      (
        await call(
          myResultGet,
          `/api/quizzes/${privSlug}/my-result`,
          {},
          { slug: privSlug },
          playerJar,
        )
      ).res.status,
      200,
    );
    assert.equal(
      (
        await call(
          myResultGet,
          `/api/quizzes/${privSlug}/my-result`,
          {},
          { slug: privSlug },
          otherJar,
        )
      ).res.status,
      404,
    );
    const lb = await call(
      leaderboardGet,
      `/api/quizzes/${privSlug}/leaderboard`,
      {},
      { slug: privSlug },
    );
    assert.equal(lb.json["entries"].length, 1);
    assert.equal(lb.text.includes("selectedOptionIndex"), false);

    // Locked quiz rejects question edit (409) but allows title edit (200)
    assert.equal(
      (
        await call(
          updateQuizPatch,
          `/api/quizzes/${privSlug}`,
          {
            method: "PATCH",
            body: JSON.stringify({ questions: sampleQuestions() }),
          },
          { slug: privSlug },
          creatorJar,
        )
      ).res.status,
      409,
    );
    assert.equal(
      (
        await call(
          updateQuizPatch,
          `/api/quizzes/${privSlug}`,
          {
            method: "PATCH",
            body: JSON.stringify({ title: "Private Chai Renamed" }),
          },
          { slug: privSlug },
          creatorJar,
        )
      ).res.status,
      200,
    );

    // Recovery brute-force lockout (4x 401 -> 429, valid code blocked)
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const res = await call(
        creatorSessionPost,
        `/api/quizzes/${privSlug}/creator/session`,
        {
          method: "POST",
          body: JSON.stringify({ recoveryCode: `FC-AAAA-BBBB-CCC${i}` }),
        },
        { slug: privSlug },
        otherJar,
      );
      statuses.push(res.res.status);
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 429]);
    assert.equal(
      (
        await call(
          creatorSessionPost,
          `/api/quizzes/${privSlug}/creator/session`,
          { method: "POST", body: JSON.stringify({ recoveryCode }) },
          { slug: privSlug },
          otherJar,
        )
      ).res.status,
      429,
    );

    // Restore flow: a stale editor must not undo the restored-private state.
    const beforeDeleteDashboard = await call(
      dashboardGet,
      `/api/quizzes/${pubSlug}/dashboard`,
      {},
      { slug: pubSlug },
      creatorJar,
    );
    assert.equal(beforeDeleteDashboard.res.status, 200);
    const staleRevision = Number(beforeDeleteDashboard.json["quiz"].revision);

    assert.equal(
      (
        await call(
          deleteQuizDelete,
          `/api/quizzes/${pubSlug}`,
          { method: "DELETE" },
          { slug: pubSlug },
          creatorJar,
        )
      ).res.status,
      200,
    );
    assert.equal(
      (await call(getQuizGet, `/api/quizzes/${pubSlug}`, {}, { slug: pubSlug }))
        .res.status,
      404,
    );
    const pubRecovery = pubCreate.json["recoveryCode"] as string;
    const restored = await call(
      restorePost,
      `/api/quizzes/${pubSlug}/restore`,
      { method: "POST", body: JSON.stringify({ recoveryCode: pubRecovery }) },
      { slug: pubSlug },
      creatorJar,
    );
    assert.equal(restored.res.status, 200);
    const pubDash = await call(
      dashboardGet,
      `/api/quizzes/${pubSlug}/dashboard`,
      {},
      { slug: pubSlug },
      creatorJar,
    );
    assert.equal(pubDash.json["quiz"].isPublic, false);
    assert.equal(pubDash.json["quiz"].isClosed, true);
    const restoredRevision = Number(pubDash.json["quiz"].revision);
    assert.equal(
      restoredRevision,
      staleRevision + 2,
      "delete and restore must each invalidate stale quiz editors",
    );

    const staleEditorUpdate = await call(
      updateQuizPatch,
      `/api/quizzes/${pubSlug}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          isPublic: true,
          expectedRevision: staleRevision,
        }),
      },
      { slug: pubSlug },
      creatorJar,
    );
    assert.equal(staleEditorUpdate.res.status, 409);
    assert.equal(staleEditorUpdate.json["code"], "REVISION_CONFLICT");

    const stillPrivate = await call(
      dashboardGet,
      `/api/quizzes/${pubSlug}/dashboard`,
      {},
      { slug: pubSlug },
      creatorJar,
    );
    assert.equal(stillPrivate.json["quiz"].isPublic, false);
    assert.equal(stillPrivate.json["quiz"].isClosed, true);

    // Backdate deleted_at 31 days -> restore returns 404, purge removes parent & all child rows
    sqlite
      .prepare("UPDATE quizzes SET deleted_at = ? WHERE id = ?")
      .run(Date.now() - 31 * 24 * 60 * 60 * 1000, privId);
    assert.equal(
      (
        await call(
          restorePost,
          `/api/quizzes/${privSlug}/restore`,
          { method: "POST", body: JSON.stringify({ recoveryCode }) },
          { slug: privSlug },
          creatorJar,
        )
      ).res.status,
      404,
    );

    await purgeExpiredDeletedQuizzes(env.DB);
    assert.equal(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM quizzes WHERE id = ?")
          .get(privId) as { c: number }
      ).c,
      0,
    );
    assert.equal(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM quiz_questions WHERE quiz_id = ?")
          .get(privId) as { c: number }
      ).c,
      0,
    );
    assert.equal(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM attempts WHERE quiz_id = ?")
          .get(privId) as { c: number }
      ).c,
      0,
    );
    assert.equal(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS c FROM play_sessions WHERE quiz_id = ?")
          .get(privId) as { c: number }
      ).c,
      0,
    );
    assert.equal(
      (
        sqlite
          .prepare(
            "SELECT COUNT(*) AS c FROM creator_sessions WHERE quiz_id = ?",
          )
          .get(privId) as { c: number }
      ).c,
      0,
    );

    // SQLite backup/restore sanity check via PRAGMA foreign_key_check
    const fkIssues = sqlite.prepare("PRAGMA foreign_key_check").all();
    assert.deepEqual(fkIssues, []);
  });

  test("spoofed leftmost X-Forwarded-For cannot bypass persistent rate limiter", async () => {
    const { call } = createHarness();
    const statuses: number[] = [];
    for (let i = 0; i < 14; i += 1) {
      const res = await call(
        creatorSessionPost,
        "/api/quizzes/ratelimit_test/creator/session",
        {
          method: "POST",
          headers: {
            "CF-Connecting-IP": "198.51.100.77",
            "X-Forwarded-For": `203.0.113.${i}, 198.51.100.77`,
          },
          body: JSON.stringify({ recoveryCode: "FC-TEST-TEST-TEST" }),
        },
        { slug: "ratelimit_test" },
      );
      statuses.push(res.res.status);
    }
    assert.ok(statuses.includes(429), `expected 429 in ${statuses.join(",")}`);
  });

  test("101-participant pagination aggregates accurately and SQLite backup/restore preserves schema and data", async () => {
    const { sqlite, call } = createHarness();
    const creatorJar = new Jar();
    const created = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Scale Pagination Quiz",
          category: "Friendship",
          creatorName: "Tester",
          questions: sampleQuestions(),
        }),
      },
      {},
      creatorJar,
    );
    assert.equal(created.res.status, 201);
    const slug = created.json["quiz"].slug as string;
    const pub = await call(getQuizGet, `/api/quizzes/${slug}`, {}, { slug });
    const questions = pub.json["quiz"].questions as Array<{ id: string }>;

    for (let i = 0; i < 101; i += 1) {
      const pJar = new Jar();
      const headers = { "CF-Connecting-IP": `198.51.100.${i + 1}` };
      const started = await call(
        playPost,
        `/api/quizzes/${slug}/play`,
        { method: "POST", headers },
        { slug },
        pJar,
      );
      assert.equal(started.res.status, 200);
      const submitted = await call(
        attemptsPost,
        `/api/quizzes/${slug}/attempts`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            playerName: `Participant ${i + 1}`,
            answers: questions.map((q, idx) => ({
              questionId: q.id,
              selectedOptionIndex: i === 100 ? [0, 1, 2][idx] : [1, 0, 0][idx],
            })),
          }),
        },
        { slug },
        pJar,
      );
      assert.equal(submitted.res.status, 201);
    }

    const page1 = await call(
      dashboardGet,
      `/api/quizzes/${slug}/dashboard?page=1`,
      {},
      { slug },
      creatorJar,
    );
    assert.equal(page1.json["stats"].totalSubmissions, 101);
    assert.equal(page1.json["stats"].averagePercentage, 1);
    assert.equal(page1.json["stats"].highestScore, 3);
    assert.equal(page1.json["participants"].length, 25);
    assert.equal(page1.json["participantPagination"].totalPages, 5);

    const page5 = await call(
      dashboardGet,
      `/api/quizzes/${slug}/dashboard?page=5`,
      {},
      { slug },
      creatorJar,
    );
    assert.equal(page5.json["participants"].length, 1);

    // Real SQLite backup & restore verification into a separate file
    const backupPath = `/tmp/friendcheck-d1-backup-${Date.now()}.sqlite`;
    sqlite.exec(`VACUUM INTO '${backupPath}'`);
    const restoredDb = new DatabaseSync(backupPath);
    try {
      const fkIssues = restoredDb.prepare("PRAGMA foreign_key_check").all();
      assert.deepEqual(fkIssues, []);
      assert.equal(
        (
          restoredDb.prepare("SELECT COUNT(*) AS c FROM attempts").get() as {
            c: number;
          }
        ).c,
        101,
      );
    } finally {
      restoredDb.close();
      const { unlinkSync } = await import("node:fs");
      unlinkSync(backupPath);
    }
  });
  test("anonymous support reports validate input and require separate administrator authentication", async () => {
    const { sqlite, env, call } = createHarness();
    env.SUPPORT_ADMIN_KEY = "support-admin-test-key-".padEnd(48, "x");
    const unauthorized = await call(
      supportAdminGet,
      "/api/support/admin/reports",
    );
    assert.equal(unauthorized.res.status, 401);

    const invalid = await call(supportReportPost, "/api/support/reports", {
      method: "POST",
      body: JSON.stringify({ category: "bug", description: "short" }),
    });
    assert.equal(invalid.res.status, 400);

    const submitted = await call(supportReportPost, "/api/support/reports", {
      method: "POST",
      body: JSON.stringify({
        category: "bug",
        description: "The submit button does not respond on mobile.",
      }),
    });
    assert.equal(submitted.res.status, 201);
    assert.equal(submitted.json["submitted"], true);
    assert.match(String(submitted.json["reference"]), /^[0-9A-F]{12}$/);

    const adminHeaders = { Authorization: `Bearer ${env.SUPPORT_ADMIN_KEY}` };
    const listed = await call(supportAdminGet, "/api/support/admin/reports", {
      headers: adminHeaders,
    });
    assert.equal(listed.res.status, 200);
    assert.equal((listed.json["reports"] as unknown[]).length, 1);
    const report = (listed.json["reports"] as Array<{ id: string }>)[0];
    assert.equal(
      submitted.json["reference"],
      report.id.replace(/-/g, "").slice(0, 12).toUpperCase(),
    );

    const updated = await call(
      supportAdminPatch,
      `/api/support/admin/reports/${report.id}`,
      {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ status: "resolved" }),
      },
      { reportId: report.id },
    );
    assert.equal(updated.res.status, 200);
    const status = sqlite
      .prepare("SELECT status FROM support_reports WHERE id = ?")
      .get(report.id) as { status: string };
    assert.equal(status.status, "resolved");

    const deleted = await call(
      supportAdminDelete,
      `/api/support/admin/reports/${report.id}`,
      { method: "DELETE", headers: adminHeaders },
      { reportId: report.id },
    );
    assert.equal(deleted.res.status, 200);
    assert.equal(
      (
        sqlite
          .prepare("SELECT COUNT(*) AS count FROM support_reports")
          .get() as { count: number }
      ).count,
      0,
    );
  });
});
