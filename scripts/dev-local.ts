import http from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createServer as createViteServer, loadEnv } from "vite";
import type { Env } from "../src/worker/env.ts";
import { onRequest as middleware } from "../functions/_middleware.ts";
import { onRequestGet as healthGet } from "../functions/api/health.ts";
import { onRequestGet as healthDbGet } from "../functions/api/health/db.ts";
import {
  onRequestGet as listQuizzesGet,
  onRequestPost as createQuizPost,
} from "../functions/api/quizzes/index.ts";
import { onRequestGet as myQuizzesGet } from "../functions/api/my-quizzes/index.ts";
import { onRequestPost as myQuizzesLogoutPost } from "../functions/api/my-quizzes/logout.ts";
import {
  onRequestDelete as quizDelete,
  onRequestGet as quizGet,
  onRequestPatch as quizPatch,
} from "../functions/api/quizzes/[slug]/index.ts";
import { onRequestGet as leaderboardGet } from "../functions/api/quizzes/[slug]/leaderboard.ts";
import { onRequestPost as playPost } from "../functions/api/quizzes/[slug]/play.ts";
import { onRequestPost as attemptsPost } from "../functions/api/quizzes/[slug]/attempts.ts";
import { onRequestGet as myResultGet } from "../functions/api/quizzes/[slug]/my-result.ts";
import { onRequestPost as restorePost } from "../functions/api/quizzes/[slug]/restore.ts";
import { onRequestGet as creatorGet } from "../functions/api/quizzes/[slug]/creator/index.ts";
import { onRequestPost as creatorSessionPost } from "../functions/api/quizzes/[slug]/creator/session.ts";
import { onRequestPost as creatorLogoutPost } from "../functions/api/quizzes/[slug]/creator/logout.ts";
import { onRequestGet as dashboardGet } from "../functions/api/quizzes/[slug]/dashboard.ts";
import { onRequestGet as sitemapGet } from "../functions/sitemap.xml.ts";
import { onRequestGet as quizSeoGet } from "../functions/quizzes/[slug]/index.ts";
import { onRequest as apiCatchall } from "../functions/api/[[catchall]].ts";
import {
  onRequestGet as creatorSpaceGet,
  onRequestPost as creatorSpacePost,
} from "../functions/api/creator-space/index.ts";
import { onRequestPatch as creatorSpacePreferencesPatch } from "../functions/api/creator-space/preferences.ts";
import { onRequestGet as creatorSpaceQuizzesGet } from "../functions/api/creator-space/quizzes.ts";
import { onRequestGet as creatorSpaceDevicesGet } from "../functions/api/creator-space/devices/index.ts";
import { onRequestPatch as creatorSpaceDevicePatch } from "../functions/api/creator-space/devices/[deviceId]/index.ts";
import { onRequestPost as creatorSpaceDeviceRevokePost } from "../functions/api/creator-space/devices/[deviceId]/revoke.ts";
import { onRequestPost as creatorSpaceRevokeOthersPost } from "../functions/api/creator-space/devices/revoke-others.ts";
import { onRequestPost as creatorSpaceRevokeAllPost } from "../functions/api/creator-space/devices/revoke-all.ts";
import { onRequestPost as creatorSpacePairingStartPost } from "../functions/api/creator-space/pairings/index.ts";
import { onRequestPost as creatorSpacePairingStatusPost } from "../functions/api/creator-space/pairings/status.ts";
import { onRequestPost as creatorSpacePairingInspectPost } from "../functions/api/creator-space/pairings/inspect.ts";
import { onRequestPost as creatorSpacePairingDecidePost } from "../functions/api/creator-space/pairings/decide.ts";
import { onRequestPost as creatorSpacePairingCompletePost } from "../functions/api/creator-space/pairings/complete.ts";
import { onRequestPost as creatorSpaceRotatePost } from "../functions/api/creator-space/recovery/rotate.ts";
import { onRequestPost as creatorSpaceRecoverPost } from "../functions/api/creator-space/recovery/recover.ts";
import { onRequestPost as creatorSpaceLegacyClaimPost } from "../functions/api/creator-space/legacy-claims.ts";
import { onRequestPost as creatorSpaceLocalImportPost } from "../functions/api/creator-space/imports/local.ts";
import { onRequestPost as creatorSpaceRestorePost } from "../functions/api/creator-space/restore.ts";
import {
  onRequestGet as creatorSpacePersonalHistoryGet,
  onRequestPost as creatorSpacePersonalHistoryPost,
} from "../functions/api/creator-space/personal-history/index.ts";
import { onRequestPost as googleOAuthCodePost } from "../functions/api/google/oauth-code.ts";

const PORT = Number.parseInt(process.env["PORT"] ?? "3000", 10) || 3000;
const HOST = "0.0.0.0";
const ROOT_DIR = process.cwd();
const DIST_DIR = path.resolve(ROOT_DIR, "dist");
const PUBLIC_DIR = path.resolve(ROOT_DIR, "public");
const STATE_DIR = path.resolve(ROOT_DIR, ".wrangler");
const DB_PATH = path.join(STATE_DIR, "local-dev.sqlite");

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

  private normalize(): { sql: string; args: unknown[] } {
    const namedParams: Record<string, unknown> = {};
    const converted = this.sql.replace(/\?(\d+)/g, (_match, rawIdx) => {
      const idx = Number(rawIdx) - 1;
      const key = `$p${rawIdx}`;
      namedParams[key] = this.params[idx] ?? null;
      return key;
    });
    if (Object.keys(namedParams).length > 0) {
      return { sql: converted, args: [namedParams] };
    }
    return {
      sql: this.sql,
      args: this.params.map((value) => (value === undefined ? null : value)),
    };
  }

  async first<T = unknown>(): Promise<T | null> {
    const { sql, args } = this.normalize();
    const stmt = this.sqlite.prepare(sql);
    const row = (
      args.length === 1 &&
      args[0] &&
      typeof args[0] === "object" &&
      !Array.isArray(args[0])
        ? stmt.get(args[0] as Record<string, never>)
        : stmt.get(...(args as never[]))
    ) as T | undefined;
    return row ?? null;
  }

  async all<T = unknown>(): Promise<{
    results: T[];
    success: true;
    meta: { changes: number };
  }> {
    const { sql, args } = this.normalize();
    const stmt = this.sqlite.prepare(sql);
    const rows = (
      args.length === 1 &&
      args[0] &&
      typeof args[0] === "object" &&
      !Array.isArray(args[0])
        ? stmt.all(args[0] as Record<string, never>)
        : stmt.all(...(args as never[]))
    ) as T[];
    return { results: rows, success: true, meta: { changes: 0 } };
  }

  async run(): Promise<{
    success: true;
    meta: { changes: number; last_row_id: number };
  }> {
    const { sql, args } = this.normalize();
    const stmt = this.sqlite.prepare(sql);
    const isReturning = /\bRETURNING\b/i.test(sql);
    const hasNamed =
      args.length === 1 &&
      args[0] &&
      typeof args[0] === "object" &&
      !Array.isArray(args[0]);
    const info = hasNamed
      ? isReturning
        ? {
            changes: stmt.all(args[0] as Record<string, never>).length,
            lastInsertRowid: 0,
          }
        : stmt.run(args[0] as Record<string, never>)
      : isReturning
        ? { changes: stmt.all(...(args as never[])).length, lastInsertRowid: 0 }
        : stmt.run(...(args as never[]));
    return {
      success: true,
      meta: {
        changes: Number(info.changes ?? 0),
        last_row_id: Number(info.lastInsertRowid ?? 0),
      },
    };
  }

  execSync(): { results: unknown[]; meta: { changes: number } } {
    const { sql, args } = this.normalize();
    const stmt = this.sqlite.prepare(sql);
    const isSelect = /^\s*SELECT\b/i.test(sql) || /\bRETURNING\b/i.test(sql);
    const hasNamed =
      args.length === 1 &&
      args[0] &&
      typeof args[0] === "object" &&
      !Array.isArray(args[0]);
    if (isSelect) {
      const results = hasNamed
        ? stmt.all(args[0] as Record<string, never>)
        : stmt.all(...(args as never[]));
      return { results, meta: { changes: results.length } };
    }
    const info = hasNamed
      ? stmt.run(args[0] as Record<string, never>)
      : stmt.run(...(args as never[]));
    return { results: [], meta: { changes: Number(info.changes ?? 0) } };
  }
}

function openLocalDatabase(): D1Database {
  mkdirSync(STATE_DIR, { recursive: true });
  const sqlite = new DatabaseSync(DB_PATH);
  sqlite.exec("PRAGMA foreign_keys = ON;");
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY NOT NULL,
       applied_at INTEGER NOT NULL
     );`,
  );

  // Backfill tracking entry when upgrading an existing pre-tracking local DB.
  const hasQuizzes = sqlite
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='quizzes'",
    )
    .get();
  if (hasQuizzes) {
    sqlite
      .prepare(
        "INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)",
      )
      .run("0001_initial.sql", Date.now());
  }

  const migrationsDir = path.resolve(ROOT_DIR, "migrations");
  const migrationFiles = readdirSync(migrationsDir)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();

  for (const file of migrationFiles) {
    const already = sqlite
      .prepare("SELECT name FROM schema_migrations WHERE name = ?")
      .get(file);
    if (already) continue;
    const sql = readFileSync(path.join(migrationsDir, file), "utf8");
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      sqlite.exec(sql);
      sqlite
        .prepare(
          "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)",
        )
        .run(file, Date.now());
      sqlite.exec("COMMIT");
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  }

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
          out.push({
            success: true,
            ...(stmt as unknown as SqliteD1PreparedStatement).execSync(),
          });
        }
        sqlite.exec("COMMIT");
        return out as D1Result<unknown>[];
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

interface MatchedRoute {
  handler: PagesFunction<Env>;
  params: Record<string, string>;
}

function matchPagesFunction(
  pathname: string,
  method: string,
): MatchedRoute | null {
  if (pathname === "/sitemap.xml" && method === "GET") {
    return { handler: sitemapGet, params: {} };
  }

  const seoMatch = pathname.match(/^\/quizzes\/([^/]+)\/?$/);
  if (seoMatch && method === "GET") {
    return {
      handler: quizSeoGet,
      params: { slug: decodeURIComponent(seoMatch[1]!) },
    };
  }

  if (!pathname.startsWith("/api/")) return null;

  if (pathname === "/api/health" && method === "GET") {
    return { handler: healthGet, params: {} };
  }
  if (pathname === "/api/health/db" && method === "GET") {
    return { handler: healthDbGet, params: {} };
  }
  if (pathname === "/api/quizzes" && method === "GET") {
    return { handler: listQuizzesGet, params: {} };
  }
  if (pathname === "/api/quizzes" && method === "POST") {
    return { handler: createQuizPost, params: {} };
  }
  if (pathname === "/api/my-quizzes" && method === "GET") {
    return { handler: myQuizzesGet, params: {} };
  }
  if (pathname === "/api/my-quizzes/logout" && method === "POST") {
    return { handler: myQuizzesLogoutPost, params: {} };
  }

  const quizMatch = pathname.match(
    /^\/api\/quizzes\/([^/]+)(?:\/(leaderboard|play|attempts|my-result|restore|dashboard|creator(?:\/(session|logout))?))?$/,
  );
  if (quizMatch) {
    const slug = decodeURIComponent(quizMatch[1]!);
    const sub = quizMatch[2];
    const creatorSub = quizMatch[3];

    if (!sub) {
      if (method === "GET") return { handler: quizGet, params: { slug } };
      if (method === "PATCH") return { handler: quizPatch, params: { slug } };
      if (method === "DELETE") return { handler: quizDelete, params: { slug } };
    } else if (sub === "leaderboard" && method === "GET") {
      return { handler: leaderboardGet, params: { slug } };
    } else if (sub === "play" && method === "POST") {
      return { handler: playPost, params: { slug } };
    } else if (sub === "attempts" && method === "POST") {
      return { handler: attemptsPost, params: { slug } };
    } else if (sub === "my-result" && method === "GET") {
      return { handler: myResultGet, params: { slug } };
    } else if (sub === "restore" && method === "POST") {
      return { handler: restorePost, params: { slug } };
    } else if (sub === "dashboard" && method === "GET") {
      return { handler: dashboardGet, params: { slug } };
    } else if (sub === "creator" && method === "GET") {
      return { handler: creatorGet, params: { slug } };
    } else if (creatorSub === "session" && method === "POST") {
      return { handler: creatorSessionPost, params: { slug } };
    } else if (creatorSub === "logout" && method === "POST") {
      return { handler: creatorLogoutPost, params: { slug } };
    }
  }

  if (pathname === "/api/google/oauth-code" && method === "POST") {
    return { handler: googleOAuthCodePost, params: {} };
  }

  if (pathname === "/api/creator-space" && method === "GET") {
    return { handler: creatorSpaceGet, params: {} };
  }
  if (pathname === "/api/creator-space" && method === "POST") {
    return { handler: creatorSpacePost, params: {} };
  }
  if (pathname === "/api/creator-space/preferences" && method === "PATCH") {
    return { handler: creatorSpacePreferencesPatch, params: {} };
  }
  if (pathname === "/api/creator-space/quizzes" && method === "GET") {
    return { handler: creatorSpaceQuizzesGet, params: {} };
  }
  if (pathname === "/api/creator-space/devices" && method === "GET") {
    return { handler: creatorSpaceDevicesGet, params: {} };
  }
  if (
    pathname === "/api/creator-space/devices/revoke-others" &&
    method === "POST"
  ) {
    return { handler: creatorSpaceRevokeOthersPost, params: {} };
  }
  if (
    pathname === "/api/creator-space/devices/revoke-all" &&
    method === "POST"
  ) {
    return { handler: creatorSpaceRevokeAllPost, params: {} };
  }
  const deviceRevokeMatch = pathname.match(
    /^\/api\/creator-space\/devices\/([^/]+)\/revoke$/,
  );
  if (deviceRevokeMatch && method === "POST") {
    return {
      handler: creatorSpaceDeviceRevokePost,
      params: { deviceId: decodeURIComponent(deviceRevokeMatch[1]!) },
    };
  }
  const deviceMatch = pathname.match(
    /^\/api\/creator-space\/devices\/([^/]+)$/,
  );
  if (deviceMatch && method === "PATCH") {
    return {
      handler: creatorSpaceDevicePatch,
      params: { deviceId: decodeURIComponent(deviceMatch[1]!) },
    };
  }
  if (pathname === "/api/creator-space/pairings" && method === "POST") {
    return { handler: creatorSpacePairingStartPost, params: {} };
  }
  if (pathname === "/api/creator-space/pairings/status" && method === "POST") {
    return { handler: creatorSpacePairingStatusPost, params: {} };
  }
  if (pathname === "/api/creator-space/pairings/inspect" && method === "POST") {
    return { handler: creatorSpacePairingInspectPost, params: {} };
  }
  if (pathname === "/api/creator-space/pairings/decide" && method === "POST") {
    return { handler: creatorSpacePairingDecidePost, params: {} };
  }
  if (
    pathname === "/api/creator-space/pairings/complete" &&
    method === "POST"
  ) {
    return { handler: creatorSpacePairingCompletePost, params: {} };
  }
  if (pathname === "/api/creator-space/recovery/rotate" && method === "POST") {
    return { handler: creatorSpaceRotatePost, params: {} };
  }
  if (pathname === "/api/creator-space/recovery/recover" && method === "POST") {
    return { handler: creatorSpaceRecoverPost, params: {} };
  }
  if (pathname === "/api/creator-space/legacy-claims" && method === "POST") {
    return { handler: creatorSpaceLegacyClaimPost, params: {} };
  }
  if (pathname === "/api/creator-space/imports/local" && method === "POST") {
    return { handler: creatorSpaceLocalImportPost, params: {} };
  }
  if (pathname === "/api/creator-space/restore" && method === "POST") {
    return { handler: creatorSpaceRestorePost, params: {} };
  }
  if (pathname === "/api/creator-space/personal-history") {
    if (method === "GET") {
      return { handler: creatorSpacePersonalHistoryGet, params: {} };
    }
    if (method === "POST") {
      return { handler: creatorSpacePersonalHistoryPost, params: {} };
    }
  }

  return { handler: apiCatchall, params: {} };
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".woff2": "font/woff2",
};

function readPublicOrDistHtml(): string {
  const distIndex = path.join(DIST_DIR, "index.html");
  if (existsSync(distIndex)) return readFileSync(distIndex, "utf8");
  return readFileSync(path.resolve(ROOT_DIR, "index.html"), "utf8");
}

function serveStaticFile(
  res: http.ServerResponse,
  baseDir: string,
  pathname: string,
): boolean {
  const safePath = path
    .normalize(decodeURIComponent(pathname))
    .replace(/^(\.\.[/\\])+/, "");
  let candidate = path.join(
    baseDir,
    safePath === "/" ? "index.html" : safePath,
  );
  if (existsSync(candidate) && statSync(candidate).isDirectory()) {
    candidate = path.join(candidate, "index.html");
  }
  if (!existsSync(candidate) || !statSync(candidate).isFile()) {
    return false;
  }
  const ext = path.extname(candidate).toLowerCase();
  res.statusCode = 200;
  res.setHeader("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
  res.end(readFileSync(candidate));
  return true;
}

async function readRequestBody(req: http.IncomingMessage): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function main(): Promise<void> {
  const localEnv = loadEnv("development", ROOT_DIR, "");
  const db = openLocalDatabase();
  const useBuiltDist =
    process.env["NODE_ENV"] === "production" &&
    existsSync(path.join(DIST_DIR, "index.html"));

  const vite = useBuiltDist
    ? null
    : await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: "spa",
      });

  const env: Env = {
    DB: db,
    ASSETS: {
      fetch: async () =>
        new Response(readPublicOrDistHtml(), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
    } as unknown as Fetcher,
    ENVIRONMENT: "development",
    SITE_ORIGIN:
      process.env["SITE_ORIGIN"] ??
      localEnv["SITE_ORIGIN"] ??
      "http://localhost:3000",
    GOOGLE_OAUTH_CLIENT_ID:
      process.env["GOOGLE_OAUTH_CLIENT_ID"] ??
      localEnv["GOOGLE_OAUTH_CLIENT_ID"],
    GOOGLE_OAUTH_CLIENT_SECRET:
      process.env["GOOGLE_OAUTH_CLIENT_SECRET"] ??
      localEnv["GOOGLE_OAUTH_CLIENT_SECRET"],
    TURNSTILE_REQUIRED:
      process.env["TURNSTILE_REQUIRED"] ??
      localEnv["TURNSTILE_REQUIRED"] ??
      "false",
    TURNSTILE_SECRET_KEY: process.env["TURNSTILE_SECRET_KEY"],
    ALLOWED_TURNSTILE_HOSTNAMES: process.env["ALLOWED_TURNSTILE_HOSTNAMES"],
  };

  const server = http.createServer(async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const hostHeader = req.headers.host ?? `127.0.0.1:${PORT}`;
    const url = new URL(req.url ?? "/", `http://${hostHeader}`);

    const matched = matchPagesFunction(url.pathname, method);
    if (matched) {
      try {
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (value === undefined) continue;
          headers.set(key, Array.isArray(value) ? value.join(", ") : value);
        }
        const rawBody =
          method === "GET" || method === "HEAD"
            ? undefined
            : await readRequestBody(req);
        const request = new Request(url.toString(), {
          method,
          headers,
          body:
            rawBody && rawBody.byteLength > 0
              ? Buffer.from(rawBody)
              : undefined,
        });

        const baseContext = {
          request,
          env,
          params: matched.params,
          waitUntil: (promise: Promise<unknown>) => {
            void promise.catch((err) =>
              console.error("Background task failed:", err),
            );
          },
          passThroughOnException: () => {},
          data: {},
          functionPath: url.pathname,
        };

        const response = await middleware({
          ...baseContext,
          next: async () =>
            matched.handler({
              ...baseContext,
              next: async () => new Response("Not Found", { status: 404 }),
            } as EventContext<Env, string, unknown>),
        } as EventContext<Env, string, unknown>);

        res.statusCode = response.status;
        response.headers.forEach((value, key) => {
          if (key.toLowerCase() !== "set-cookie") {
            res.setHeader(key, value);
          }
        });
        const setCookies =
          typeof (
            response.headers as Headers & { getSetCookie?: () => string[] }
          ).getSetCookie === "function"
            ? (
                response.headers as Headers & { getSetCookie: () => string[] }
              ).getSetCookie()
            : [];
        if (setCookies.length > 0) {
          res.setHeader("Set-Cookie", setCookies);
        }
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (err) {
        console.error("Local dev handler error:", err);
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(
          JSON.stringify({ error: "An unexpected server error occurred." }),
        );
      }
      return;
    }

    if (url.pathname === "/privacy") {
      res.statusCode = 308;
      res.setHeader("Location", "/privacy/");
      res.end();
      return;
    }
    if (url.pathname === "/privacy/") {
      if (
        serveStaticFile(
          res,
          useBuiltDist ? DIST_DIR : PUBLIC_DIR,
          "/privacy/index.html",
        )
      )
        return;
    }

    if (vite) {
      vite.middlewares(req, res, () => {
        if (!serveStaticFile(res, PUBLIC_DIR, url.pathname)) {
          res.statusCode = 404;
          res.end("Not found");
        }
      });
      return;
    }

    if (serveStaticFile(res, DIST_DIR, url.pathname)) return;
    if (serveStaticFile(res, PUBLIC_DIR, url.pathname)) return;
    serveStaticFile(res, DIST_DIR, "/index.html");
  });

  server.listen(PORT, HOST, () => {
    console.log(
      `FriendCheck local dev server listening on http://localhost:${PORT} (SQLite D1 shim: ${DB_PATH})`,
    );
  });

  const shutdown = () => {
    server.close(() => {
      void vite?.close().finally(() => process.exit(0));
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
