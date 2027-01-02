import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Env } from "../src/worker/env.ts";
import {
  onRequestGet as getSpaceGet,
  onRequestPost as createSpacePost,
} from "../functions/api/creator-space/index.ts";
import { onRequestPatch as patchSpacePrefs } from "../functions/api/creator-space/preferences.ts";
import { onRequestGet as listSpaceDevicesGet } from "../functions/api/creator-space/devices/index.ts";
import { onRequestPatch as renameDevicePatch } from "../functions/api/creator-space/devices/[deviceId]/index.ts";
import { onRequestPost as revokeDevicePost } from "../functions/api/creator-space/devices/[deviceId]/revoke.ts";
import { onRequestPost as revokeOthersPost } from "../functions/api/creator-space/devices/revoke-others.ts";
import { onRequestPost as revokeAllPost } from "../functions/api/creator-space/devices/revoke-all.ts";
import { onRequestPost as startPairingPost } from "../functions/api/creator-space/pairings/index.ts";
import { onRequestPost as pairingStatusPost } from "../functions/api/creator-space/pairings/status.ts";
import { onRequestPost as inspectPairingPost } from "../functions/api/creator-space/pairings/inspect.ts";
import { onRequestPost as decidePairingPost } from "../functions/api/creator-space/pairings/decide.ts";
import { onRequestPost as completePairingPost } from "../functions/api/creator-space/pairings/complete.ts";
import { onRequestPost as rotateKeyPost } from "../functions/api/creator-space/recovery/rotate.ts";
import { onRequestPost as recoverSpacePost } from "../functions/api/creator-space/recovery/recover.ts";
import { onRequestGet as spaceQuizzesGet } from "../functions/api/creator-space/quizzes.ts";
import { onRequestPost as creatorSpaceRestorePost } from "../functions/api/creator-space/restore.ts";
import { onRequestPost as legacyClaimPost } from "../functions/api/creator-space/legacy-claims.ts";
import { onRequestPost as localImportPost } from "../functions/api/creator-space/imports/local.ts";
import {
  onRequestGet as personalHistoryGet,
  onRequestPost as personalHistoryPost,
} from "../functions/api/creator-space/personal-history/index.ts";
import { onRequestPost as createQuizPost } from "../functions/api/quizzes/index.ts";
import {
  onRequestDelete as deleteQuizDelete,
  onRequestGet as getQuizGet,
  onRequestPatch as updateQuizPatch,
} from "../functions/api/quizzes/[slug]/index.ts";
import { onRequestGet as creatorGet } from "../functions/api/quizzes/[slug]/creator/index.ts";
import { onRequestPost as creatorSessionPost } from "../functions/api/quizzes/[slug]/creator/session.ts";
import { onRequestGet as dashboardGet } from "../functions/api/quizzes/[slug]/dashboard.ts";
import { onRequestPost as playPost } from "../functions/api/quizzes/[slug]/play.ts";
import { onRequestPost as attemptsPost } from "../functions/api/quizzes/[slug]/attempts.ts";
import {
  purgeExpiredDevicePairings,
  purgeExpiredOrRevokedSpaceSessions,
} from "../src/worker/creatorSpaceService.ts";
import { onRequest as middlewareOnRequest } from "../functions/_middleware.ts";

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
    const hasNamed =
      params.length === 1 &&
      params[0] &&
      typeof params[0] === "object" &&
      !Array.isArray(params[0]);
    const info = hasNamed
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
  get(name: string): string | undefined {
    return this.map.get(name);
  }
  header() {
    return Array.from(this.map.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }
}

function createHarness() {
  const sqlite = new DatabaseSync(":memory:");
  const m1 = readFileSync(
    path.resolve(process.cwd(), "migrations/0001_initial.sql"),
    "utf8",
  );
  const m2 = readFileSync(
    path.resolve(process.cwd(), "migrations/0002_creator_spaces.sql"),
    "utf8",
  );
  const m3 = readFileSync(
    path.resolve(
      process.cwd(),
      "migrations/0003_creator_space_pairing_integrity.sql",
    ),
    "utf8",
  );
  const m4 = readFileSync(
    path.resolve(
      process.cwd(),
      "migrations/0004_creator_space_personal_history.sql",
    ),
    "utf8",
  );
  const m6 = readFileSync(
    path.resolve(
      process.cwd(),
      "migrations/0006_creator_space_backup_restore.sql",
    ),
    "utf8",
  );
  const m7 = readFileSync(
    path.resolve(
      process.cwd(),
      "migrations/0007_creator_space_sync_tombstones.sql",
    ),
    "utf8",
  );
  sqlite.exec(m1);
  sqlite.exec(m2);
  sqlite.exec(m3);
  sqlite.exec(m4);
  sqlite.exec(m6);
  sqlite.exec(m7);

  const env: Env = {
    DB: createSqliteD1(sqlite),
    ASSETS: { fetch: async () => new Response("ok") } as unknown as Fetcher,
    ENVIRONMENT: "development",
    SITE_ORIGIN: "https://friendcheck.devdas74.com",
    TURNSTILE_REQUIRED: "false",
  };

  let ipCounter = 1;
  async function call(
    handler: PagesFunction<Env>,
    urlPath: string,
    init: RequestInit = {},
    params: Record<string, string> = {},
    jar?: Jar,
    clientIp?: string,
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
    if (!headers.has("CF-Connecting-IP")) {
      headers.set(
        "CF-Connecting-IP",
        clientIp ?? `198.51.100.${(ipCounter++ % 240) + 1}`,
      );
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
      prompt: "Morning drink?",
      options: ["Tea", "Coffee", "Water"],
      correctOptionIndex: 0,
      note: "Always tea first.",
    },
    {
      prompt: "Favorite season?",
      options: ["Winter", "Monsoon", "Summer"],
      correctOptionIndex: 1,
    },
  ];
}

describe("Accountless Creator Space D1 runtime & security verification", () => {
  test("personal history cursor pagination returns every record exactly once", async () => {
    const { call } = createHarness();
    const owner = new Jar();
    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "History pagination owner" }),
      },
      {},
      owner,
    );
    assert.equal(created.res.status, 201);

    const enabled = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          syncPersonalHistory: true,
        }),
      },
      {},
      owner,
    );
    assert.equal(enabled.res.status, 200);

    const attempts = Array.from({ length: 101 }, (_, index) => ({
      id: `cursor-attempt-${String(index).padStart(3, "0")}`,
      quizId: "cursor-quiz",
      quizTitle: "Cursor pagination",
      playerName: "Maya",
      score: 1,
      totalQuestions: 1,
      percentage: 100,
      durationSeconds: 3,
      answers: [index % 4],
      completedAt: new Date(Date.now() - index * 1000).toISOString(),
    }));

    for (let index = 0; index < attempts.length; index += 25) {
      const uploaded = await call(
        personalHistoryPost,
        "/api/creator-space/personal-history",
        {
          method: "POST",
          body: JSON.stringify({ attempts: attempts.slice(index, index + 25) }),
        },
        {},
        owner,
      );
      assert.equal(uploaded.res.status, 200);
      assert.equal(
        uploaded.json["inserted"],
        attempts.slice(index, index + 25).length,
      );
    }

    const firstPage = await call(
      personalHistoryGet,
      "/api/creator-space/personal-history",
      {},
      {},
      owner,
    );
    assert.equal(firstPage.res.status, 200);
    assert.equal(firstPage.json["attempts"].length, 100);
    assert.equal(firstPage.json["hasMore"], true);
    const snapshotCursor = firstPage.json["snapshotCursor"] as number;

    const concurrentUpload = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      {
        method: "POST",
        body: JSON.stringify({
          attempts: [
            {
              id: "cursor-attempt-after-snapshot",
              quizId: "cursor-quiz",
              quizTitle: "Cursor pagination",
              playerName: "Maya",
              score: 1,
              totalQuestions: 1,
              percentage: 100,
              durationSeconds: 3,
              answers: [0],
              completedAt: new Date().toISOString(),
            },
          ],
        }),
      },
      {},
      owner,
    );
    assert.equal(concurrentUpload.res.status, 200);

    const secondPage = await call(
      personalHistoryGet,
      `/api/creator-space/personal-history?after=${firstPage.json["nextCursor"]}&through=${snapshotCursor}`,
      {},
      {},
      owner,
    );
    assert.equal(secondPage.res.status, 200);
    assert.equal(secondPage.json["attempts"].length, 1);
    assert.equal(secondPage.json["hasMore"], false);

    const ids = [
      ...(firstPage.json["attempts"] as Array<{ id: string }>).map(
        (item) => item.id,
      ),
      ...(secondPage.json["attempts"] as Array<{ id: string }>).map(
        (item) => item.id,
      ),
    ];
    assert.equal(new Set(ids).size, 101);
  });

  test("concurrent duplicate local preference imports commit once and reject reserved names", async () => {
    const { sqlite, call } = createHarness();
    const owner = new Jar();
    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Import owner" }),
      },
      {},
      owner,
    );
    assert.equal(created.res.status, 201);

    const payload = {
      sourceKey: "browser-local-storage",
      items: [
        {
          dedupKey: "preference:display-name:concurrent",
          recordType: "creator_preference",
          payload: { defaultCreatorName: "Maya" },
        },
      ],
    };
    const [first, second] = await Promise.all([
      call(
        localImportPost,
        "/api/creator-space/imports/local",
        { method: "POST", body: JSON.stringify(payload) },
        {},
        owner,
      ),
      call(
        localImportPost,
        "/api/creator-space/imports/local",
        { method: "POST", body: JSON.stringify(payload) },
        {},
        owner,
      ),
    ]);
    assert.equal(first.res.status, 200);
    assert.equal(second.res.status, 200);
    assert.equal(
      Number(first.json["imported"]) + Number(second.json["imported"]),
      1,
    );
    assert.equal(
      Number(first.json["skipped"]) + Number(second.json["skipped"]),
      1,
    );

    const spaceRow = sqlite
      .prepare(
        "SELECT default_creator_name, revision FROM creator_spaces LIMIT 1",
      )
      .get() as { default_creator_name: string; revision: number };
    assert.equal(spaceRow.default_creator_name, "Maya");
    assert.equal(Number(spaceRow.revision), 2);

    const reserved = await call(
      localImportPost,
      "/api/creator-space/imports/local",
      {
        method: "POST",
        body: JSON.stringify({
          sourceKey: "browser-local-storage",
          items: [
            {
              dedupKey: "preference:reserved-name",
              recordType: "creator_preference",
              payload: { defaultCreatorName: "Admin" },
            },
          ],
        }),
      },
      {},
      owner,
    );
    assert.equal(reserved.res.status, 200);
    assert.equal(reserved.json["imported"], 0);
    assert.equal(reserved.json["rejected"], 1);
    const unchanged = sqlite
      .prepare("SELECT default_creator_name FROM creator_spaces LIMIT 1")
      .get() as { default_creator_name: string };
    assert.equal(unchanged.default_creator_name, "Maya");
  });

  test("personal attempt history is opt-in, isolated, paginated, and idempotent", async () => {
    const { sqlite, call } = createHarness();
    const owner = new Jar();
    const otherSpace = new Jar();

    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "History owner" }),
      },
      {},
      owner,
    );
    assert.equal(created.res.status, 201);
    assert.equal(created.json["space"].preferences.syncPersonalHistory, false);

    const attempt = {
      id: "local-attempt-001",
      quizId: "legacy-quiz-001",
      quizTitle: "Weekend favourites",
      playerName: "Maya",
      score: 2,
      totalQuestions: 3,
      percentage: 66.67,
      durationSeconds: 24,
      answers: [0, 1, 2],
      completedAt: new Date(Date.now() - 60_000).toISOString(),
    };

    const blocked = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      { method: "POST", body: JSON.stringify({ attempts: [attempt] }) },
      {},
      owner,
    );
    assert.equal(blocked.res.status, 409);

    const enabled = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          syncPersonalHistory: true,
        }),
      },
      {},
      owner,
    );
    assert.equal(enabled.res.status, 200);
    assert.equal(enabled.json["space"].preferences.syncPersonalHistory, true);

    const firstImport = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      { method: "POST", body: JSON.stringify({ attempts: [attempt] }) },
      {},
      owner,
    );
    assert.equal(firstImport.res.status, 200);
    assert.equal(firstImport.json["inserted"], 1);
    assert.equal(firstImport.json["skipped"], 0);

    const duplicateImport = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      { method: "POST", body: JSON.stringify({ attempts: [attempt] }) },
      {},
      owner,
    );
    assert.equal(duplicateImport.res.status, 200);
    assert.equal(duplicateImport.json["inserted"], 0);
    assert.equal(duplicateImport.json["skipped"], 1);

    const invalid = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      {
        method: "POST",
        body: JSON.stringify({
          attempts: [{ ...attempt, percentage: 99 }],
        }),
      },
      {},
      owner,
    );
    assert.equal(invalid.res.status, 400);

    const listed = await call(
      personalHistoryGet,
      "/api/creator-space/personal-history",
      {},
      {},
      owner,
    );
    assert.equal(listed.res.status, 200);
    assert.equal(listed.json["hasMore"], false);
    assert.ok(Number(listed.json["nextCursor"]) > 0);
    assert.equal(listed.json["attempts"][0].id, attempt.id);
    assert.deepEqual(listed.json["attempts"][0].answers, [0, 1, 2]);
    assert.equal(
      Object.prototype.hasOwnProperty.call(
        listed.json["attempts"][0],
        "correctOptionIndex",
      ),
      false,
    );

    // Personal records never enter official creator-side submission tables.
    const officialCount = sqlite
      .prepare("SELECT COUNT(*) AS total FROM attempts")
      .get() as { total: number };
    assert.equal(Number(officialCount.total), 0);

    // Another Creator Space cannot read this Space's personal history.
    const second = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Other owner" }),
      },
      {},
      otherSpace,
    );
    assert.equal(second.res.status, 201);
    const secondEnabled = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          syncPersonalHistory: true,
        }),
      },
      {},
      otherSpace,
    );
    assert.equal(secondEnabled.res.status, 200);
    const isolated = await call(
      personalHistoryGet,
      "/api/creator-space/personal-history",
      {},
      {},
      otherSpace,
    );
    assert.equal(isolated.res.status, 200);
    assert.equal(isolated.json["attempts"].length, 0);
    assert.equal(isolated.json["hasMore"], false);

    // Turning sync off stops future uploads but preserves owner read access for backup.
    const disabled = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 2,
          syncPersonalHistory: false,
        }),
      },
      {},
      owner,
    );
    assert.equal(disabled.res.status, 200);
    const disabledRead = await call(
      personalHistoryGet,
      "/api/creator-space/personal-history",
      {},
      {},
      owner,
    );
    assert.equal(disabledRead.res.status, 200);
    assert.equal(disabledRead.json["attempts"].length, 1);
    assert.equal(disabledRead.json["hasMore"], false);
    const retained = sqlite
      .prepare("SELECT COUNT(*) AS total FROM creator_personal_attempts")
      .get() as { total: number };
    assert.equal(Number(retained.total), 1);
    const blockedUpload = await call(
      personalHistoryPost,
      "/api/creator-space/personal-history",
      {
        method: "POST",
        body: JSON.stringify({
          attempts: [
            {
              id: "attempt-after-sync-disabled",
              quizId: "cursor-quiz",
              quizTitle: "Cursor pagination",
              playerName: "Maya",
              score: 1,
              totalQuestions: 1,
              percentage: 100,
              durationSeconds: 3,
              answers: [0],
              completedAt: new Date().toISOString(),
            },
          ],
        }),
      },
      {},
      owner,
    );
    assert.equal(blockedUpload.res.status, 409);
  });

  test("rolling session expiry, expired-device status, active counts, and revocation-safe cookie refresh", async () => {
    const { sqlite, env, call } = createHarness();
    const firstDevice = new Jar();
    const secondDevice = new Jar();

    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "First device" }),
      },
      {},
      firstDevice,
    );
    assert.equal(created.res.status, 201);
    const firstDeviceId = created.json["space"].currentDevice.id as string;
    const recoveryKey = created.json["recoveryKey"] as string;

    const recovered = await call(
      recoverSpacePost,
      "/api/creator-space/recovery/recover",
      {
        method: "POST",
        body: JSON.stringify({
          recoveryKey,
          deviceLabel: "Second device",
        }),
      },
      {},
      secondDevice,
    );
    assert.equal(recovered.res.status, 200);
    assert.equal(recovered.json["space"].activeDeviceCount, 2);

    // An expired session must not count as an active device, even while its
    // device row remains marked active for audit/history purposes.
    sqlite
      .prepare(
        "UPDATE creator_device_sessions SET expires_at = ? WHERE device_id = ?",
      )
      .run(Date.now() - 1000, firstDeviceId);

    const listed = await call(
      listSpaceDevicesGet,
      "/api/creator-space/devices",
      {},
      {},
      secondDevice,
    );
    assert.equal(listed.res.status, 200);
    const expiredRow = (
      listed.json["devices"] as Array<Record<string, unknown>>
    ).find((device) => device["id"] === firstDeviceId);
    assert.equal(expiredRow?.["status"], "expired");
    assert.equal(
      (listed.json["devices"] as Array<Record<string, unknown>>).find(
        (device) => device["id"] !== firstDeviceId,
      )?.["status"],
      "active",
    );

    const summary = await call(
      getSpaceGet,
      "/api/creator-space",
      {},
      {},
      secondDevice,
    );
    assert.equal(summary.res.status, 200);
    assert.equal(summary.json["space"].activeDeviceCount, 1);

    // Simulate authenticated activity after the write-throttle interval.
    const secondDeviceId = secondDevice.get("fc_space_session")!;
    const secondDeviceRow = sqlite
      .prepare("SELECT id FROM creator_devices WHERE label = ?")
      .get("Second device") as { id: string };
    const now = Date.now();
    sqlite
      .prepare(
        "UPDATE creator_device_sessions SET last_seen_at = ?, expires_at = ? WHERE device_id = ?",
      )
      .run(now - 6 * 60 * 1000, now + 60 * 1000, secondDeviceRow.id);

    // Exercise the shared API middleware through an ungated route. The
    // Creator Space endpoint itself is intentionally blocked for public
    // requests while the feature-readiness gate is disabled.
    const invokeMiddleware = async (setCookie?: string) => {
      const request = new Request("http://127.0.0.1:3000/api/health/db", {
        headers: { Cookie: `fc_space_session=${secondDeviceId}` },
      });
      const responseHeaders = new Headers({
        "Content-Type": "application/json",
      });
      if (setCookie) responseHeaders.set("Set-Cookie", setCookie);
      const context = {
        request,
        env,
        params: {},
        waitUntil: (promise: Promise<unknown>) => {
          void promise.catch(() => {});
        },
        passThroughOnException: () => {},
        next: async () =>
          new Response("{}", {
            status: 200,
            headers: responseHeaders,
          }),
        data: {},
        functionPath: "/api/health/db",
      };
      return middlewareOnRequest(context as never);
    };

    const refreshed = await invokeMiddleware();
    const refreshedCookies =
      (
        refreshed.headers as Headers & { getSetCookie?: () => string[] }
      ).getSetCookie?.() ?? [];
    assert.ok(
      refreshedCookies.some((cookie) => cookie.includes("fc_space_session=")),
      "active session should receive a refreshed HttpOnly cookie",
    );
    const refreshedSession = sqlite
      .prepare(
        "SELECT expires_at, last_seen_at FROM creator_device_sessions WHERE device_id = ?",
      )
      .get(secondDeviceRow.id) as { expires_at: number; last_seen_at: number };
    assert.ok(
      refreshedSession.expires_at > Date.now() + 29 * 24 * 60 * 60 * 1000,
    );
    assert.ok(refreshedSession.last_seen_at >= now);

    // A route-issued replacement session cookie must not be overwritten by
    // refreshing the old request cookie.
    sqlite
      .prepare(
        "UPDATE creator_device_sessions SET last_seen_at = ? WHERE device_id = ?",
      )
      .run(Date.now() - 6 * 60 * 1000, secondDeviceRow.id);
    const replacement = await invokeMiddleware(
      "fc_space_session=replacement-session-token; Path=/api; HttpOnly; Secure; SameSite=Lax",
    );
    const replacementCookies = (
      replacement.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie?.() ?? [replacement.headers.get("Set-Cookie") ?? ""];
    assert.ok(
      replacementCookies.some((cookie) =>
        cookie.includes("fc_space_session=replacement-session-token"),
      ),
    );
    assert.equal(
      replacementCookies.some((cookie) =>
        cookie.includes(`fc_space_session=${secondDeviceId}`),
      ),
      false,
    );

    // Revocation between requests must prevent the middleware from reissuing
    // a cookie, even when the old browser still sends its token.
    sqlite
      .prepare(
        "UPDATE creator_devices SET status = 'revoked', revoked_at = ? WHERE id = ?",
      )
      .run(Date.now(), secondDeviceRow.id);
    sqlite
      .prepare(
        "UPDATE creator_device_sessions SET revoked_at = ? WHERE device_id = ? AND revoked_at IS NULL",
      )
      .run(Date.now(), secondDeviceRow.id);
    const afterRevocation = await invokeMiddleware();
    const revokedCookies =
      (
        afterRevocation.headers as Headers & { getSetCookie?: () => string[] }
      ).getSetCookie?.() ?? [];
    assert.equal(
      revokedCookies.some((cookie) => cookie.includes("fc_space_session=")),
      false,
    );
  });

  test("migrations/0002_creator_spaces.sql adds all expected tables, revision column, and triggers cleanly", () => {
    const { sqlite } = createHarness();
    const tables = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const tableNames = tables.map((t) => t.name);
    for (const expected of [
      "creator_spaces",
      "creator_devices",
      "creator_device_sessions",
      "creator_space_recovery",
      "device_pairings",
      "quiz_space_ownership",
      "creator_local_imports",
      "creator_personal_attempts",
    ]) {
      assert.ok(tableNames.includes(expected), `missing table ${expected}`);
    }

    const triggers = sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name",
      )
      .all() as Array<{ name: string }>;
    const triggerNames = triggers.map((t) => t.name);
    for (const expected of [
      "quiz_space_ownership_immutable_space",
      "creator_device_sessions_require_active_device",
      "device_pairings_valid_transition",
      "device_pairings_approve_requires_space",
      "device_pairings_consume_requires_session",
      "device_pairings_expire_on_approver_revocation",
      "device_pairings_approve_requires_active_approver",
      "device_pairings_consume_requires_active_approver",
      "device_pairings_consume_requires_active_issued_session",
    ]) {
      assert.ok(triggerNames.includes(expected), `missing trigger ${expected}`);
    }

    const spaceCols = sqlite
      .prepare("PRAGMA table_info(creator_spaces)")
      .all() as Array<{ name: string }>;
    assert.ok(
      spaceCols.some((column) => column.name === "sync_personal_history"),
    );

    const quizCols = sqlite
      .prepare("PRAGMA table_info(quizzes)")
      .all() as Array<{ name: string }>;
    assert.ok(quizCols.some((c) => c.name === "revision"));
  });

  test("pairing integrity expires approved requests when the approver is revoked", async () => {
    const { sqlite, call } = createHarness();
    const approver = new Jar();
    const requester = new Jar();

    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Approver device" }),
      },
      {},
      approver,
    );
    assert.equal(created.res.status, 201);
    const approverDeviceId = created.json["space"].currentDevice.id as string;

    const pairing = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      { method: "POST", body: JSON.stringify({ deviceLabel: "New device" }) },
      {},
      requester,
    );
    assert.equal(pairing.res.status, 201);

    const approved = await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId: pairing.json["pairingId"],
          confirmationCode: pairing.json["confirmationCode"],
          decision: "approve",
        }),
      },
      {},
      approver,
    );
    assert.equal(approved.res.status, 200);

    const revoked = await call(
      revokeDevicePost,
      `/api/creator-space/devices/${approverDeviceId}/revoke`,
      { method: "POST" },
      { deviceId: approverDeviceId },
      approver,
    );
    assert.equal(revoked.res.status, 200);

    const status = await call(
      pairingStatusPost,
      "/api/creator-space/pairings/status",
      {
        method: "POST",
        body: JSON.stringify({ pairingSecret: pairing.json["pairingSecret"] }),
      },
      {},
      requester,
    );
    assert.equal(status.json["status"], "expired");

    const completed = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      {
        method: "POST",
        body: JSON.stringify({ pairingSecret: pairing.json["pairingSecret"] }),
      },
      {},
      requester,
    );
    assert.equal(completed.res.status, 410);
    assert.equal(
      Number(
        (
          sqlite.prepare("SELECT COUNT(*) AS n FROM creator_devices").get() as {
            n: number;
          }
        ).n,
      ),
      1,
    );
  });

  test("pairing approval SQL rejects a device revoked after request authentication", async () => {
    const { sqlite, call } = createHarness();
    const approver = new Jar();
    const requester = new Jar();

    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Approver device" }),
      },
      {},
      approver,
    );
    const deviceId = created.json["space"].currentDevice.id as string;
    const spaceId = created.json["space"].id as string;
    const pairing = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      { method: "POST", body: JSON.stringify({ deviceLabel: "Requester" }) },
      {},
      requester,
    );

    const sessionRow = sqlite
      .prepare(
        "SELECT id, device_id, space_id, expires_at FROM creator_device_sessions WHERE device_id = ?",
      )
      .get(deviceId) as {
      id: string;
      device_id: string;
      space_id: string;
      expires_at: number;
    };
    sqlite
      .prepare(
        "UPDATE creator_devices SET status = 'revoked', revoked_at = ? WHERE id = ?",
      )
      .run(Date.now(), deviceId);

    const staleApproval = await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId: pairing.json["pairingId"],
          confirmationCode: pairing.json["confirmationCode"],
          decision: "approve",
        }),
      },
      {},
      approver,
    );
    // The HTTP layer rejects the now-revoked cookie before the service runs.
    assert.equal(staleApproval.res.status, 401);

    // Also prove the database trigger blocks a stale approval write after the route's
    // authentication step has already completed.
    assert.throws(
      () =>
        sqlite
          .prepare(
            `UPDATE device_pairings
             SET status = 'approved', approved_space_id = ?, approved_by_device_id = ?, approved_at = ?
             WHERE id = ?`,
          )
          .run(spaceId, deviceId, Date.now(), pairing.json["pairingId"]),
      /PAIRING_APPROVER_INACTIVE/,
    );
    assert.ok(sessionRow.expires_at > Date.now());
    assert.equal(sessionRow.space_id, spaceId);
  });

  test("pairing completion rejects an approver whose session was revoked after approval", async () => {
    const { sqlite, call } = createHarness();
    const approver = new Jar();
    const requester = new Jar();

    const created = await call(
      createSpacePost,
      "/api/creator-space",
      { method: "POST", body: JSON.stringify({ deviceLabel: "Approver" }) },
      {},
      approver,
    );
    const approverDeviceId = created.json["space"].currentDevice.id as string;
    const pairing = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      { method: "POST", body: JSON.stringify({ deviceLabel: "Requester" }) },
      {},
      requester,
    );
    const approved = await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId: pairing.json["pairingId"],
          confirmationCode: pairing.json["confirmationCode"],
          decision: "approve",
        }),
      },
      {},
      approver,
    );
    assert.equal(approved.res.status, 200);

    sqlite
      .prepare(
        "UPDATE creator_device_sessions SET revoked_at = ? WHERE device_id = ?",
      )
      .run(Date.now(), approverDeviceId);

    const completed = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      {
        method: "POST",
        body: JSON.stringify({ pairingSecret: pairing.json["pairingSecret"] }),
      },
      {},
      requester,
    );
    assert.equal(completed.res.status, 409);
    assert.equal(
      Number(
        (
          sqlite.prepare("SELECT COUNT(*) AS n FROM creator_devices").get() as {
            n: number;
          }
        ).n,
      ),
      1,
    );
    assert.equal(
      (
        sqlite
          .prepare("SELECT status FROM device_pairings WHERE id = ?")
          .get(pairing.json["pairingId"]) as { status: string }
      ).status,
      "approved",
    );
  });

  test("pairing decision endpoint enforces persistent rate limiting", async () => {
    const { call } = createHarness();
    const approver = new Jar();
    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Rate limit device" }),
      },
      {},
      approver,
    );
    assert.equal(created.res.status, 201);

    const body = {
      pairingId: "00000000-0000-4000-8000-000000000099",
      confirmationCode: "ABC-DEF",
      decision: "reject",
    };
    const statuses: number[] = [];
    for (let i = 0; i < 21; i += 1) {
      const response = await call(
        decidePairingPost,
        "/api/creator-space/pairings/decide",
        { method: "POST", body: JSON.stringify(body) },
        {},
        approver,
        "203.0.113.77",
      );
      statuses.push(response.res.status);
    }
    assert.equal(
      statuses.slice(0, 20).every((status) => status === 409),
      true,
    );
    assert.equal(statuses[20], 429);
  });

  test("multi-device pairing, approval, replay protection, race safety, and device lifecycle", async () => {
    const { sqlite, call } = createHarness();
    const devA = new Jar();
    const devB = new Jar();
    const attacker = new Jar();

    // Unauthenticated status reports authenticated: false without leaking anything
    const initial = await call(getSpaceGet, "/api/creator-space", {}, {}, devA);
    assert.equal(initial.res.status, 200);
    assert.equal(initial.json["authenticated"], false);

    // Create Space on Device A
    const created = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({
          deviceLabel: "Laptop A",
          defaultCreatorName: "Maya",
          locale: "en",
          defaultIsPublic: false,
        }),
      },
      {},
      devA,
    );
    assert.equal(created.res.status, 201);
    assert.match(created.json["recoveryKey"], /^FCS-/);
    assert.equal(created.json["space"].activeDeviceCount, 1);
    const spaceId = created.json["space"].id as string;
    const deviceAId = created.json["space"].currentDevice.id as string;
    const setCookie = created.res.headers.get("Set-Cookie") ?? "";
    assert.match(setCookie, /fc_space_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Path=\/api/i);

    // Recovery key is never stored in plaintext in SQLite
    const rawRecoveryRows = JSON.stringify(
      sqlite.prepare("SELECT * FROM creator_space_recovery").all(),
    );
    assert.equal(rawRecoveryRows.includes(created.json["recoveryKey"]), false);

    // Device B starts pairing
    const pairStart = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      {
        method: "POST",
        body: JSON.stringify({ deviceLabel: "Phone B" }),
      },
      {},
      devB,
    );
    assert.equal(pairStart.res.status, 201);
    const { pairingId, pairingSecret, confirmationCode, qrPayload } =
      pairStart.json as {
        pairingId: string;
        pairingSecret: string;
        confirmationCode: string;
        qrPayload: string;
      };
    assert.equal(qrPayload.startsWith("fc-pair-v1:"), true);
    assert.equal(qrPayload.includes("http"), false);

    // Completing before approval fails
    const earlyComplete = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      {
        method: "POST",
        body: JSON.stringify({ pairingSecret }),
      },
      {},
      devB,
    );
    assert.equal(earlyComplete.res.status, 409);

    // Inspecting via QR payload on Device A shows metadata but grants NOTHING to Device B yet
    const inspected = await call(
      inspectPairingPost,
      "/api/creator-space/pairings/inspect",
      {
        method: "POST",
        body: JSON.stringify({ qrPayload }),
      },
      {},
      devA,
    );
    assert.equal(inspected.res.status, 200);
    assert.equal(inspected.json["pairing"].pairingId, pairingId);
    assert.equal(inspected.json["pairing"].confirmationCode, confirmationCode);

    const statusAfterInspect = await call(
      pairingStatusPost,
      "/api/creator-space/pairings/status",
      {
        method: "POST",
        body: JSON.stringify({ pairingSecret }),
      },
      {},
      devB,
    );
    assert.equal(statusAfterInspect.json["status"], "pending");

    // Wrong confirmation code cannot approve
    const wrongCodeApprove = await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId,
          confirmationCode: "ZZZ-999",
          decision: "approve",
        }),
      },
      {},
      devA,
    );
    assert.equal(wrongCodeApprove.res.status, 409);

    // Device A approves explicitly with matching confirmation code
    const approved = await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId,
          confirmationCode,
          decision: "approve",
        }),
      },
      {},
      devA,
    );
    assert.equal(approved.res.status, 200);
    assert.equal(approved.json["status"], "approved");

    // Concurrent completion race: exactly one succeeds (200) and the attacker gets 409
    const [c1, c2] = await Promise.all([
      call(
        completePairingPost,
        "/api/creator-space/pairings/complete",
        { method: "POST", body: JSON.stringify({ pairingSecret }) },
        {},
        devB,
      ),
      call(
        completePairingPost,
        "/api/creator-space/pairings/complete",
        { method: "POST", body: JSON.stringify({ pairingSecret }) },
        {},
        attacker,
      ),
    ]);
    assert.deepEqual([c1.res.status, c2.res.status].sort(), [200, 409]);
    const winnerJar = c1.res.status === 200 ? devB : attacker;
    const loserJar = c1.res.status === 200 ? attacker : devB;
    const deviceBId = (c1.res.status === 200 ? c1 : c2).json["space"]
      .currentDevice.id as string;

    // Legitimate device holding the issued cookie gets idempotent replay (200)
    const legitReplay = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      { method: "POST", body: JSON.stringify({ pairingSecret }) },
      {},
      winnerJar,
    );
    assert.equal(legitReplay.res.status, 200);
    assert.equal(legitReplay.json["idempotentReplay"], true);
    assert.equal(legitReplay.json["space"].id, spaceId);

    // Unauthorized replay without the issued cookie is rejected (409)
    const stolenReplay = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      { method: "POST", body: JSON.stringify({ pairingSecret }) },
      {},
      loserJar,
    );
    assert.equal(stolenReplay.res.status, 409);

    // Rejected pairing cannot be completed
    const rejectStart = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      { method: "POST", body: JSON.stringify({ deviceLabel: "Stranger" }) },
      {},
      loserJar,
    );
    await call(
      decidePairingPost,
      "/api/creator-space/pairings/decide",
      {
        method: "POST",
        body: JSON.stringify({
          pairingId: rejectStart.json["pairingId"],
          confirmationCode: rejectStart.json["confirmationCode"],
          decision: "reject",
        }),
      },
      {},
      devA,
    );
    const rejectedComplete = await call(
      completePairingPost,
      "/api/creator-space/pairings/complete",
      {
        method: "POST",
        body: JSON.stringify({
          pairingSecret: rejectStart.json["pairingSecret"],
        }),
      },
      {},
      loserJar,
    );
    assert.equal(rejectedComplete.res.status, 403);

    // Expired pairing cannot be approved or completed
    const expStart = await call(
      startPairingPost,
      "/api/creator-space/pairings",
      { method: "POST", body: JSON.stringify({ deviceLabel: "Old Tab" }) },
      {},
      loserJar,
    );
    sqlite
      .prepare("UPDATE device_pairings SET expires_at = ? WHERE id = ?")
      .run(Date.now() - 5000, expStart.json["pairingId"]);
    const expInspect = await call(
      inspectPairingPost,
      "/api/creator-space/pairings/inspect",
      {
        method: "POST",
        body: JSON.stringify({
          confirmationCode: expStart.json["confirmationCode"],
        }),
      },
      {},
      devA,
    );
    assert.equal(expInspect.res.status, 410);

    // List and rename devices
    const devicesRes = await call(
      listSpaceDevicesGet,
      "/api/creator-space/devices",
      {},
      {},
      devA,
    );
    assert.equal(devicesRes.res.status, 200);
    assert.equal(devicesRes.json["devices"].length, 2);

    const renameRes = await call(
      renameDevicePatch,
      `/api/creator-space/devices/${deviceBId}`,
      { method: "PATCH", body: JSON.stringify({ label: "Maya iPhone" }) },
      { deviceId: deviceBId },
      devA,
    );
    assert.equal(renameRes.res.status, 200);
    assert.equal(renameRes.json["device"].label, "Maya iPhone");

    // Device A revokes Device B; Device A stays active, Device B loses access
    const revokeRes = await call(
      revokeDevicePost,
      `/api/creator-space/devices/${deviceBId}/revoke`,
      { method: "POST" },
      { deviceId: deviceBId },
      devA,
    );
    assert.equal(revokeRes.res.status, 200);
    assert.equal(revokeRes.json["revokedSelf"], false);

    const afterRevokeB = await call(
      getSpaceGet,
      "/api/creator-space",
      {},
      {},
      winnerJar,
    );
    assert.equal(afterRevokeB.json["authenticated"], false);
    const afterRevokeA = await call(
      getSpaceGet,
      "/api/creator-space",
      {},
      {},
      devA,
    );
    assert.equal(afterRevokeA.json["authenticated"], true);
    assert.equal(afterRevokeA.json["space"].activeDeviceCount, 1);

    // Verify revoke-others and revoke-all (with confirm guard)
    const unconfirmedAll = await call(
      revokeAllPost,
      "/api/creator-space/devices/revoke-all",
      { method: "POST", body: JSON.stringify({ confirm: false }) },
      {},
      devA,
    );
    assert.equal(unconfirmedAll.res.status, 400);

    // Recover to add a third device without revoking Device A
    const devC = new Jar();
    const recovered = await call(
      recoverSpacePost,
      "/api/creator-space/recovery/recover",
      {
        method: "POST",
        body: JSON.stringify({
          recoveryKey: created.json["recoveryKey"],
          deviceLabel: "Work Desktop",
        }),
      },
      {},
      devC,
    );
    assert.equal(recovered.res.status, 200);
    assert.equal(recovered.json["space"].activeDeviceCount, 2);

    const revOthers = await call(
      revokeOthersPost,
      "/api/creator-space/devices/revoke-others",
      { method: "POST" },
      {},
      devC,
    );
    assert.equal(revOthers.res.status, 200);
    assert.equal(revOthers.json["revokedCount"], 1);
    assert.equal(
      (await call(getSpaceGet, "/api/creator-space", {}, {}, devA)).json[
        "authenticated"
      ],
      false,
    );
    assert.equal(
      (await call(getSpaceGet, "/api/creator-space", {}, {}, devC)).json[
        "authenticated"
      ],
      true,
    );

    const revAll = await call(
      revokeAllPost,
      "/api/creator-space/devices/revoke-all",
      { method: "POST", body: JSON.stringify({ confirm: true }) },
      {},
      devC,
    );
    assert.equal(revAll.res.status, 200);
    assert.equal(
      (await call(getSpaceGet, "/api/creator-space", {}, {}, devC)).json[
        "authenticated"
      ],
      false,
    );

    // Verify cleanup removes expired pairings & expired/revoked sessions safely
    sqlite
      .prepare("UPDATE device_pairings SET expires_at = ?")
      .run(Date.now() - 2 * 60 * 60 * 1000);
    sqlite
      .prepare("UPDATE creator_device_sessions SET revoked_at = ?")
      .run(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const purgedPairings = await purgeExpiredDevicePairings({
      prepare: (s: string) => new SqliteD1PreparedStatement(sqlite, s),
    } as unknown as D1Database);
    const purgedSessions = await purgeExpiredOrRevokedSpaceSessions({
      prepare: (s: string) => new SqliteD1PreparedStatement(sqlite, s),
    } as unknown as D1Database);
    assert.ok(purgedPairings >= 3);
    assert.ok(purgedSessions >= 3);

    // Verify foreign key integrity
    assert.ok(deviceAId.length > 0);
    assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(), []);
  });

  test("recovery key rotation, lockout, cross-Space IDOR denial, and optimistic concurrency", async () => {
    const { sqlite, call } = createHarness();
    const space1Jar = new Jar();
    const space2Jar = new Jar();
    const recoveryJar = new Jar();
    const playerJar = new Jar();

    const s1 = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({
          deviceLabel: "Space 1 Main",
          defaultCreatorName: "Maya",
        }),
      },
      {},
      space1Jar,
    );
    const s2 = await call(
      createSpacePost,
      "/api/creator-space",
      {
        method: "POST",
        body: JSON.stringify({
          deviceLabel: "Space 2 Main",
          defaultCreatorName: "Rohan",
        }),
      },
      {},
      space2Jar,
    );
    const key1 = s1.json["recoveryKey"] as string;
    const s1DeviceId = s1.json["space"].currentDevice.id as string;

    // Cross-Space IDOR on device rename & revoke is denied (404)
    assert.equal(
      (
        await call(
          renameDevicePatch,
          `/api/creator-space/devices/${s1DeviceId}`,
          { method: "PATCH", body: JSON.stringify({ label: "Hijacked" }) },
          { deviceId: s1DeviceId },
          space2Jar,
        )
      ).res.status,
      404,
    );
    assert.equal(
      (
        await call(
          revokeDevicePost,
          `/api/creator-space/devices/${s1DeviceId}/revoke`,
          { method: "POST" },
          { deviceId: s1DeviceId },
          space2Jar,
        )
      ).res.status,
      404,
    );
    assert.equal(s2.res.status, 201);

    // Space preferences optimistic concurrency
    const prefOk = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({ expectedRevision: 1, locale: "hi" }),
      },
      {},
      space1Jar,
    );
    assert.equal(prefOk.res.status, 200);
    assert.equal(prefOk.json["space"].revision, 2);

    const prefStale = await call(
      patchSpacePrefs,
      "/api/creator-space/preferences",
      {
        method: "PATCH",
        body: JSON.stringify({ expectedRevision: 1, locale: "en" }),
      },
      {},
      space1Jar,
    );
    assert.equal(prefStale.res.status, 409);
    assert.equal(prefStale.json["code"], "REVISION_CONFLICT");
    assert.equal(prefStale.json["serverState"].revision, 2);
    assert.equal(prefStale.json["serverState"].preferences.locale, "hi");

    // Create quiz under Space 1
    const createdQuiz = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Space One Quiz",
          category: "Friendship",
          creatorName: "Maya",
          questions: sampleQuestions(),
        }),
      },
      {},
      space1Jar,
    );
    assert.equal(createdQuiz.res.status, 201);
    const slug = createdQuiz.json["quiz"].slug as string;
    const quizId = createdQuiz.json["quiz"].id as string;
    assert.equal(createdQuiz.json["quiz"].revision, 1);
    assert.equal(createdQuiz.json["quiz"].spaceOwned, true);

    // Cross-Space IDOR on quiz creator read, dashboard, update, delete is denied (401)
    assert.equal(
      (
        await call(
          creatorGet,
          `/api/quizzes/${slug}/creator`,
          {},
          { slug },
          space2Jar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (
        await call(
          dashboardGet,
          `/api/quizzes/${slug}/dashboard`,
          {},
          { slug },
          space2Jar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (
        await call(
          updateQuizPatch,
          `/api/quizzes/${slug}`,
          { method: "PATCH", body: JSON.stringify({ title: "Hijacked" }) },
          { slug },
          space2Jar,
        )
      ).res.status,
      401,
    );
    assert.equal(
      (
        await call(
          deleteQuizDelete,
          `/api/quizzes/${slug}`,
          { method: "DELETE" },
          { slug },
          space2Jar,
        )
      ).res.status,
      401,
    );

    // Public route never leaks answer keys or Space internals
    const pub = await call(
      getQuizGet,
      `/api/quizzes/${slug}`,
      {},
      { slug },
      playerJar,
    );
    assert.equal(pub.res.status, 200);
    assert.equal(pub.text.includes("correctOptionIndex"), false);
    assert.equal(pub.text.includes("Always tea first"), false);

    // Immutable ownership trigger prevents moving quiz between Spaces directly
    const s2Id = s2.json["space"].id as string;
    assert.throws(
      () =>
        sqlite
          .prepare(
            "UPDATE quiz_space_ownership SET space_id = ? WHERE quiz_id = ?",
          )
          .run(s2Id, quizId),
      /QUIZ_ALREADY_OWNED/,
    );

    // Quiz metadata & question edits enforce expectedRevision (409 REVISION_CONFLICT)
    const editMeta = await call(
      updateQuizPatch,
      `/api/quizzes/${slug}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          title: "Updated Once",
          expectedRevision: 1,
        }),
      },
      { slug },
      space1Jar,
    );
    assert.equal(editMeta.res.status, 200);
    assert.equal(editMeta.json["quiz"].revision, 2);

    const staleMeta = await call(
      updateQuizPatch,
      `/api/quizzes/${slug}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          title: "Stale Overwrite",
          expectedRevision: 1,
        }),
      },
      { slug },
      space1Jar,
    );
    assert.equal(staleMeta.res.status, 409);
    assert.equal(staleMeta.json["code"], "REVISION_CONFLICT");
    assert.equal(staleMeta.json["serverQuiz"].title, "Updated Once");
    assert.equal(staleMeta.json["serverQuiz"].revision, 2);

    // Stale question edit does NOT delete or corrupt existing questions
    const staleQuestions = await call(
      updateQuizPatch,
      `/api/quizzes/${slug}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 1,
          questions: [
            {
              prompt: "Should never save",
              options: ["A", "B"],
              correctOptionIndex: 0,
            },
          ],
        }),
      },
      { slug },
      space1Jar,
    );
    assert.equal(staleQuestions.res.status, 409);
    assert.equal(staleQuestions.json["code"], "REVISION_CONFLICT");
    const qCountAfterStale = (
      sqlite
        .prepare("SELECT COUNT(*) AS c FROM quiz_questions WHERE quiz_id = ?")
        .get(quizId) as { c: number }
    ).c;
    assert.equal(qCountAfterStale, 2);

    // Participant attempt locks questions even on Space-owned quizzes
    await call(
      playPost,
      `/api/quizzes/${slug}/play`,
      { method: "POST" },
      { slug },
      playerJar,
    );
    const pubQuestions = pub.json["quiz"].questions as Array<{ id: string }>;
    const attempt = await call(
      attemptsPost,
      `/api/quizzes/${slug}/attempts`,
      {
        method: "POST",
        body: JSON.stringify({
          playerName: "Ananya",
          answers: pubQuestions.map((q) => ({
            questionId: q.id,
            selectedOptionIndex: 0,
          })),
        }),
      },
      { slug },
      playerJar,
    );
    assert.equal(attempt.res.status, 201);

    const lockedQuestionEdit = await call(
      updateQuizPatch,
      `/api/quizzes/${slug}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          expectedRevision: 2,
          questions: sampleQuestions(),
        }),
      },
      { slug },
      space1Jar,
    );
    assert.equal(lockedQuestionEdit.res.status, 409);

    // Rotate recovery key: old key fails with generic 401, new key recovers without revoking Device 1
    const rotated = await call(
      rotateKeyPost,
      "/api/creator-space/recovery/rotate",
      { method: "POST" },
      {},
      space1Jar,
    );
    assert.equal(rotated.res.status, 200);
    const key2 = rotated.json["recoveryKey"] as string;
    assert.equal(rotated.json["keyVersion"], 2);
    assert.notEqual(key1, key2);

    const oldKeyTry = await call(
      recoverSpacePost,
      "/api/creator-space/recovery/recover",
      { method: "POST", body: JSON.stringify({ recoveryKey: key1 }) },
      {},
      recoveryJar,
    );
    assert.equal(oldKeyTry.res.status, 401);
    assert.equal(oldKeyTry.json["error"], "Invalid recovery key.");

    // 5 invalid guesses against valid key2's keyId trigger persistent 429 lockout
    const key2Parts = key2.split("-");
    const wrongSecret = `FCS-${key2Parts[1]}-${key2Parts[2]}-AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG`;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = await call(
        recoverSpacePost,
        "/api/creator-space/recovery/recover",
        { method: "POST", body: JSON.stringify({ recoveryKey: wrongSecret }) },
        {},
        recoveryJar,
      );
      statuses.push(r.res.status);
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 429]);

    // Even the real key2 is temporarily blocked while locked
    const blockedValid = await call(
      recoverSpacePost,
      "/api/creator-space/recovery/recover",
      { method: "POST", body: JSON.stringify({ recoveryKey: key2 }) },
      {},
      recoveryJar,
    );
    assert.equal(blockedValid.res.status, 429);

    // After lockout expires, valid key2 adds recoveryJar as device #2 while space1Jar stays active
    sqlite
      .prepare(
        "UPDATE creator_space_recovery SET locked_until = ? WHERE status = 'active'",
      )
      .run(Date.now() - 1000);
    const recovered = await call(
      recoverSpacePost,
      "/api/creator-space/recovery/recover",
      {
        method: "POST",
        body: JSON.stringify({
          recoveryKey: key2,
          deviceLabel: "Recovered Tab",
        }),
      },
      {},
      recoveryJar,
    );
    assert.equal(recovered.res.status, 200);
    assert.equal(recovered.json["space"].activeDeviceCount, 2);

    const quizzesOnRecovered = await call(
      spaceQuizzesGet,
      "/api/creator-space/quizzes",
      {},
      {},
      recoveryJar,
    );
    assert.equal(quizzesOnRecovered.res.status, 200);
    assert.equal(quizzesOnRecovered.json["quizzes"].length, 1);
    assert.equal(quizzesOnRecovered.json["quizzes"][0].slug, slug);
  });

  test("explicit legacy single-quiz claim and idempotent local import preserve legacy FC-* flows", async () => {
    const { call } = createHarness();
    const legacyJar = new Jar();
    const space1Jar = new Jar();
    const space2Jar = new Jar();

    // Create two legacy quizzes outside any Space
    const legacyA = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Legacy Via Session",
          category: "Music",
          creatorName: "Maya",
          questions: sampleQuestions(),
        }),
      },
      {},
      legacyJar,
    );
    const legacyB = await call(
      createQuizPost,
      "/api/quizzes",
      {
        method: "POST",
        body: JSON.stringify({
          title: "Legacy Via Code",
          category: "Food",
          creatorName: "Maya",
          questions: sampleQuestions(),
        }),
      },
      {},
      new Jar(),
    );
    const slugA = legacyA.json["quiz"].slug as string;
    const slugB = legacyB.json["quiz"].slug as string;
    const codeB = legacyB.json["recoveryCode"] as string;

    await call(
      createSpacePost,
      "/api/creator-space",
      { method: "POST", body: JSON.stringify({ deviceLabel: "S1" }) },
      {},
      space1Jar,
    );
    await call(
      createSpacePost,
      "/api/creator-space",
      { method: "POST", body: JSON.stringify({ deviceLabel: "S2" }) },
      {},
      space2Jar,
    );

    // Claiming without proof is rejected (401)
    assert.equal(
      (
        await call(
          legacyClaimPost,
          "/api/creator-space/legacy-claims",
          {
            method: "POST",
            body: JSON.stringify({ slug: slugB, confirm: true }),
          },
          {},
          space1Jar,
        )
      ).res.status,
      401,
    );

    // Claiming with wrong recovery code is rejected (401)
    assert.equal(
      (
        await call(
          legacyClaimPost,
          "/api/creator-space/legacy-claims",
          {
            method: "POST",
            body: JSON.stringify({
              slug: slugB,
              recoveryCode: "FC-AAAA-BBBB-CCCC",
              confirm: true,
            }),
          },
          {},
          space1Jar,
        )
      ).res.status,
      401,
    );

    // Claim legacyA via active legacy fc_creator cookie (copy cookie onto space1Jar request)
    const claimA = await call(
      legacyClaimPost,
      "/api/creator-space/legacy-claims",
      {
        method: "POST",
        headers: {
          Cookie: `${space1Jar.header()}; ${legacyJar.header()}`,
        },
        body: JSON.stringify({ slug: slugA, confirm: true }),
      },
      {},
    );
    assert.equal(claimA.res.status, 200);
    assert.equal(claimA.json["status"], "claimed");
    assert.equal(claimA.json["claimMethod"], "legacy_session");

    // Claim legacyB via its legacy recovery code
    const claimB = await call(
      legacyClaimPost,
      "/api/creator-space/legacy-claims",
      {
        method: "POST",
        body: JSON.stringify({
          slug: slugB,
          recoveryCode: codeB,
          confirm: true,
        }),
      },
      {},
      space1Jar,
    );
    assert.equal(claimB.res.status, 200);
    assert.equal(claimB.json["claimMethod"], "legacy_recovery_code");

    // Re-claiming from same Space is idempotent (already_claimed)
    const reClaim = await call(
      legacyClaimPost,
      "/api/creator-space/legacy-claims",
      {
        method: "POST",
        body: JSON.stringify({ slug: slugB, confirm: true }),
      },
      {},
      space1Jar,
    );
    assert.equal(reClaim.res.status, 200);
    assert.equal(reClaim.json["status"], "already_claimed");

    // Another Space cannot steal legacyB (409)
    const steal = await call(
      legacyClaimPost,
      "/api/creator-space/legacy-claims",
      {
        method: "POST",
        body: JSON.stringify({
          slug: slugB,
          recoveryCode: codeB,
          confirm: true,
        }),
      },
      {},
      space2Jar,
    );
    assert.equal(steal.res.status, 409);

    // Legacy per-quiz recovery code still works standalone after claiming
    const legacyAuthJar = new Jar();
    const legacyLogin = await call(
      creatorSessionPost,
      `/api/quizzes/${slugB}/creator/session`,
      {
        method: "POST",
        body: JSON.stringify({ recoveryCode: codeB }),
      },
      { slug: slugB },
      legacyAuthJar,
    );
    assert.equal(legacyLogin.res.status, 200);

    // Local import: imports creator_preference once, skips duplicate, rejects participant_attempt & legacy_quiz_claim_ref
    const importPayload = {
      sourceKey: "browser_local_storage",
      items: [
        {
          dedupKey: "pref:creator_name",
          recordType: "creator_preference",
          payload: { defaultCreatorName: "Maya D." },
        },
        {
          dedupKey: "attempt:1",
          recordType: "participant_attempt",
          payload: { score: 3 },
        },
        {
          dedupKey: "legacy:quiz1",
          recordType: "legacy_quiz_claim_ref",
          payload: { slug: slugB },
        },
      ],
    };
    const imp1 = await call(
      localImportPost,
      "/api/creator-space/imports/local",
      { method: "POST", body: JSON.stringify(importPayload) },
      {},
      space1Jar,
    );
    assert.equal(imp1.res.status, 200);
    assert.equal(imp1.json["imported"], 1);
    assert.equal(imp1.json["skipped"], 0);
    assert.equal(imp1.json["rejected"], 2);

    // Re-importing the exact same payload skips the preference idempotently
    const imp2 = await call(
      localImportPost,
      "/api/creator-space/imports/local",
      { method: "POST", body: JSON.stringify(importPayload) },
      {},
      space1Jar,
    );
    assert.equal(imp2.res.status, 200);
    assert.equal(imp2.json["imported"], 0);
    assert.equal(imp2.json["skipped"], 1);
    assert.equal(imp2.json["rejected"], 2);

    // Older local preference does not overwrite newer server preference
    const impOlder = await call(
      localImportPost,
      "/api/creator-space/imports/local",
      {
        method: "POST",
        body: JSON.stringify({
          sourceKey: "browser_local_storage",
          items: [
            {
              dedupKey: "pref:older_name",
              recordType: "creator_preference",
              updatedAt: "2020-01-01T00:00:00.000Z",
              payload: { defaultCreatorName: "Stale Name" },
            },
          ],
        }),
      },
      {},
      space1Jar,
    );
    assert.equal(impOlder.res.status, 200);
    assert.equal(impOlder.json["imported"], 0);
    assert.equal(impOlder.json["skipped"], 1);

    const spaceSummary = await call(
      getSpaceGet,
      "/api/creator-space",
      {},
      {},
      space1Jar,
    );
    assert.equal(
      spaceSummary.json["space"].preferences.defaultCreatorName,
      "Maya D.",
    );
  });
});

test("Creator Space restore clones quizzes, restores results and history, then exposes the quiz", async () => {
  const { sqlite, call } = createHarness();
  const owner = new Jar();
  const created = await call(
    createSpacePost,
    "/api/creator-space",
    {
      method: "POST",
      body: JSON.stringify({ deviceLabel: "Backup restore owner" }),
    },
    {},
    owner,
  );
  assert.equal(created.res.status, 201);

  const activeBefore = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "active-status" }),
    },
    {},
    owner,
  );
  assert.equal(activeBefore.res.status, 200);
  assert.equal(activeBefore.json["active"], null);
  assert.deepEqual(activeBefore.json["recentCompleted"], []);

  const begun = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "begin",
        sourceSpaceId: "source-space-that-was-lost",
        expectedQuizCount: 1,
        expectedQuestionCount: 1,
        expectedAttemptCount: 1,
        expectedPersonalAttemptCount: 1,
        expectedManifestChunks: 2,
        snapshotHash: "a".repeat(64),
        preferences: {
          defaultCreatorName: "Maya",
          locale: "en",
          defaultIsPublic: false,
          syncPersonalHistory: true,
        },
      }),
    },
    {},
    owner,
  );
  assert.equal(begun.res.status, 201);
  const restoreId = begun.json["restoreId"] as string;
  assert.equal(begun.json["mode"], "clone");

  const activeDuring = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "active-status" }),
    },
    {},
    owner,
  );
  assert.equal(activeDuring.res.status, 200);
  assert.equal(activeDuring.json["active"]["restoreId"], restoreId);
  assert.equal(activeDuring.json["active"]["snapshotHash"], "a".repeat(64));
  assert.deepEqual(activeDuring.json["recentCompleted"], []);
  const quizItem = {
    kind: "quiz",
    expectedParticipantCount: 1,
    quiz: {
      id: "source-quiz-restore",
      slug: "source-quiz-restore",
      title: "Backup quiz",
      description: "Restored quiz",
      category: "Friendship",
      creatorName: "Maya",
      createdAt: "2027-01-01T10:00:00.000Z",
      questions: [
        {
          id: "source-question-restore",
          prompt: "Tea or coffee?",
          options: ["Tea", "Coffee"],
          correctIndex: 0,
        },
      ],
      isPublic: true,
      isClosed: false,
      isLocked: true,
    },
  };
  const quizManifest = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 0,
        items: [quizItem],
      }),
    },
    {},
    owner,
  );
  assert.equal(quizManifest.res.status, 200);
  const repeatedQuizManifest = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 0,
        items: [quizItem],
      }),
    },
    {},
    owner,
  );
  assert.equal(repeatedQuizManifest.res.status, 200);
  assert.equal(repeatedQuizManifest.json["alreadyStaged"], true);

  const attemptManifest = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 1,
        items: [
          {
            kind: "attempt",
            id: "source-attempt-restore",
            sourceQuizId: "source-quiz-restore",
            participant: {
              attemptId: "source-attempt-restore",
              playerName: "Ravi",
              score: 1,
              totalQuestions: 1,
              percentage: 100,
              durationSeconds: 5,
              completedAt: "2027-01-01T11:00:00.000Z",
              answers: [
                {
                  questionId: "source-question-restore",
                  selectedOptionIndex: 0,
                },
              ],
            },
          },
          {
            kind: "personal_attempt",
            id: "source-personal-attempt",
            quizId: "source-quiz-restore",
            attempt: {
              id: "source-personal-attempt",
              quizId: "source-quiz-restore",
              quizTitle: "Backup quiz",
              playerName: "Maya",
              score: 1,
              totalQuestions: 1,
              percentage: 100,
              durationSeconds: 5,
              answers: [0],
              completedAt: "2027-01-01T11:00:00.000Z",
            },
          },
        ],
      }),
    },
    {},
    owner,
  );
  assert.equal(attemptManifest.res.status, 200);

  const preflight = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "preflight", restoreId }),
    },
    {},
    owner,
  );
  assert.equal(preflight.res.status, 200);
  assert.equal(preflight.json["status"], "preflighted");
  assert.equal(preflight.json["processed"], 4);

  const mappedQuiz = sqlite
    .prepare(
      "SELECT source_id, target_id, source_slug, target_slug, status FROM creator_space_restore_objects WHERE restore_id = ? AND kind = 'quiz'",
    )
    .get(restoreId) as {
    source_id: string;
    target_id: string;
    source_slug: string;
    target_slug: string;
    status: string;
  };
  assert.equal(mappedQuiz.status, "ready");
  assert.equal(mappedQuiz.target_id, mappedQuiz.source_id);
  assert.equal(mappedQuiz.target_slug, mappedQuiz.source_slug);

  const liveQuizCountBeforeRestore = sqlite
    .prepare("SELECT COUNT(*) AS total FROM quizzes")
    .get() as { total: number };
  assert.equal(Number(liveQuizCountBeforeRestore.total), 0);

  const createdQuiz = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "restore-quiz",
        restoreId,
        sourceQuizId: "source-quiz-restore",
      }),
    },
    {},
    owner,
  );
  assert.equal(createdQuiz.res.status, 200);
  const targetSlug = createdQuiz.json["slug"] as string;

  const hiddenWhilePending = await call(
    getQuizGet,
    `/api/quizzes/${targetSlug}`,
    {},
    { slug: targetSlug },
  );
  assert.equal(hiddenWhilePending.res.status, 404);

  const officialAttempt = {
    id: "source-attempt-restore",
    playerName: "Ravi",
    score: 1,
    totalQuestions: 1,
    percentage: 100,
    durationSeconds: 5,
    completedAt: "2027-01-01T11:00:00.000Z",
    answers: [
      {
        questionId: "source-question-restore",
        selectedOptionIndex: 0,
      },
    ],
  };
  const restoredAttempts = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "restore-attempts",
        restoreId,
        sourceQuizId: "source-quiz-restore",
        attempts: [officialAttempt],
      }),
    },
    {},
    owner,
  );
  assert.equal(restoredAttempts.res.status, 200);
  assert.equal(restoredAttempts.json["restored"], 1);

  const restoredPersonalHistory = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "restore-personal-history",
        restoreId,
        attempts: [
          {
            id: "source-personal-attempt",
            quizId: "source-quiz-restore",
            quizTitle: "Backup quiz",
            playerName: "Maya",
            score: 1,
            totalQuestions: 1,
            percentage: 100,
            durationSeconds: 5,
            answers: [0],
            completedAt: "2027-01-01T11:00:00.000Z",
          },
        ],
      }),
    },
    {},
    owner,
  );
  assert.equal(restoredPersonalHistory.res.status, 200);
  assert.equal(restoredPersonalHistory.json["restored"], 1);

  const completed = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "complete", restoreId }),
    },
    {},
    owner,
  );
  assert.equal(completed.res.status, 200);
  assert.equal(completed.json["preferencesRestored"], true);

  const visibleAfterRestore = await call(
    getQuizGet,
    `/api/quizzes/${targetSlug}`,
    {},
    { slug: targetSlug },
  );
  assert.equal(visibleAfterRestore.res.status, 200);

  const restoredQuiz = sqlite
    .prepare(
      "SELECT restore_pending, restore_id, is_public, submission_count, is_locked FROM quizzes WHERE id = ?",
    )
    .get(createdQuiz.json["quizId"]) as {
    restore_pending: number;
    restore_id: string | null;
    is_public: number;
    submission_count: number;
    is_locked: number;
  };
  assert.equal(Number(restoredQuiz.restore_pending), 0);
  assert.equal(restoredQuiz.restore_id, null);
  assert.equal(Number(restoredQuiz.is_public), 1);
  assert.equal(Number(restoredQuiz.submission_count), 1);
  assert.equal(Number(restoredQuiz.is_locked), 1);

  const answerCount = sqlite
    .prepare("SELECT COUNT(*) AS total FROM attempt_answers")
    .get() as { total: number };
  assert.equal(Number(answerCount.total), 1);
  const personalCount = sqlite
    .prepare("SELECT COUNT(*) AS total FROM creator_personal_attempts")
    .get() as { total: number };
  assert.equal(Number(personalCount.total), 1);
  const restoredPersonal = sqlite
    .prepare("SELECT source_device_id FROM creator_personal_attempts LIMIT 1")
    .get() as { source_device_id: string | null };
  assert.equal(restoredPersonal.source_device_id, null);
});

test("Creator Space restore rejects invalid participant answers during preflight before creating quizzes", async () => {
  const { sqlite, call } = createHarness();
  const owner = new Jar();
  const created = await call(
    createSpacePost,
    "/api/creator-space",
    {
      method: "POST",
      body: JSON.stringify({ deviceLabel: "Invalid backup preflight test" }),
    },
    {},
    owner,
  );
  assert.equal(created.res.status, 201);

  const begun = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "begin",
        sourceSpaceId: "invalid-source-space",
        expectedQuizCount: 1,
        expectedQuestionCount: 1,
        expectedAttemptCount: 1,
        expectedPersonalAttemptCount: 0,
        expectedManifestChunks: 2,
        snapshotHash: "b".repeat(64),
        preferences: {
          defaultCreatorName: null,
          locale: "en",
          defaultIsPublic: false,
          syncPersonalHistory: false,
        },
      }),
    },
    {},
    owner,
  );
  assert.equal(begun.res.status, 201);
  const restoreId = begun.json["restoreId"] as string;

  const quiz = {
    id: "invalid-preflight-quiz",
    slug: "invalid-preflight-quiz",
    title: "Preflight validation",
    description: "",
    category: "Friendship",
    creatorName: "Maya",
    createdAt: "2027-01-01T10:00:00.000Z",
    questions: [
      {
        id: "invalid-preflight-question",
        prompt: "Tea or coffee?",
        options: ["Tea", "Coffee"],
        correctIndex: 0,
      },
    ],
    isPublic: true,
    isClosed: false,
    isLocked: false,
  };
  const quizChunk = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 0,
        items: [{ kind: "quiz", quiz, expectedParticipantCount: 1 }],
      }),
    },
    {},
    owner,
  );
  assert.equal(quizChunk.res.status, 200);

  const attemptChunk = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 1,
        items: [
          {
            kind: "attempt",
            id: "invalid-preflight-attempt",
            sourceQuizId: quiz.id,
            participant: {
              attemptId: "invalid-preflight-attempt",
              playerName: "Ravi",
              score: 0,
              totalQuestions: 1,
              percentage: 0,
              durationSeconds: 5,
              completedAt: "2027-01-01T11:00:00.000Z",
              answers: [
                {
                  questionId: "invalid-preflight-question",
                  selectedOptionIndex: 0,
                },
              ],
            },
          },
        ],
      }),
    },
    {},
    owner,
  );
  assert.equal(attemptChunk.res.status, 200);

  const preflight = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "preflight", restoreId }),
    },
    {},
    owner,
  );
  assert.equal(preflight.res.status, 400);
  assert.match(String(preflight.json["error"]), /score does not match/i);
  const quizzes = sqlite
    .prepare("SELECT COUNT(*) AS total FROM quizzes")
    .get() as { total: number };
  assert.equal(Number(quizzes.total), 0);
});

test("Creator Space restore rejects personal history when backup sync opt-in is off", async () => {
  const { call } = createHarness();
  const owner = new Jar();
  const created = await call(
    createSpacePost,
    "/api/creator-space",
    {
      method: "POST",
      body: JSON.stringify({ deviceLabel: "Restore opt-in owner" }),
    },
    {},
    owner,
  );
  assert.equal(created.res.status, 201);

  const begun = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "begin",
        sourceSpaceId: "lost-space-with-opt-out",
        expectedQuizCount: 0,
        expectedQuestionCount: 0,
        expectedAttemptCount: 0,
        expectedPersonalAttemptCount: 0,
        expectedManifestChunks: 1,
        snapshotHash: "b".repeat(64),
        preferences: {
          defaultCreatorName: null,
          locale: "en",
          defaultIsPublic: false,
          syncPersonalHistory: false,
        },
      }),
    },
    {},
    owner,
  );
  assert.equal(begun.res.status, 201);
  const restoreId = begun.json["restoreId"] as string;

  const manifest = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "manifest",
        restoreId,
        chunkIndex: 0,
        items: [],
      }),
    },
    {},
    owner,
  );
  assert.equal(manifest.res.status, 200);

  const preflight = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({ operation: "preflight", restoreId }),
    },
    {},
    owner,
  );
  assert.equal(preflight.res.status, 200);
  assert.equal(preflight.json["status"], "preflighted");

  const rejected = await call(
    creatorSpaceRestorePost,
    "/api/creator-space/restore",
    {
      method: "POST",
      body: JSON.stringify({
        operation: "restore-personal-history",
        restoreId,
        attempts: [
          {
            id: "must-not-import",
            quizId: "source-quiz",
            quizTitle: "Private quiz",
            playerName: "Maya",
            score: 1,
            totalQuestions: 1,
            percentage: 100,
            durationSeconds: 5,
            answers: [0],
            completedAt: "2027-01-01T11:00:00.000Z",
          },
        ],
      }),
    },
    {},
    owner,
  );
  assert.equal(rejected.res.status, 409);
  assert.match(
    String(rejected.json["error"]),
    /effective sync opt-in is enabled/i,
  );
});
