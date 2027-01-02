import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  extractD1Rows,
  isApplicationSchemaObject,
  tableInfoStatement,
  type D1SchemaObject,
} from "./d1-schema-inspection.ts";

type ColumnInfo = {
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | number | null;
  pk: number;
};
type SchemaObject = D1SchemaObject & { columns: ColumnInfo[] | null };

const migrationsDir = join(process.cwd(), "migrations");
const migrationFiles = (await readdir(migrationsDir))
  .filter((name) => /^\d+_.*\.sql$/.test(name))
  .sort();

if (migrationFiles.length === 0) {
  throw new Error("No numbered SQL migrations were found.");
}

const db = new Database(":memory:");
db.exec("PRAGMA foreign_keys = ON;");

for (const file of migrationFiles) {
  db.exec(await readFile(join(migrationsDir, file), "utf8"));
}

const objectQuery = `
  SELECT type, name, tbl_name, sql
  FROM sqlite_master
  WHERE type IN ('table', 'index', 'trigger')
  ORDER BY type, name
`;

function readLocalSchema(): SchemaObject[] {
  const objects = db
    .query<D1SchemaObject, []>(objectQuery)
    .all()
    .filter(isApplicationSchemaObject);

  return objects.map((object) => ({
    ...object,
    columns:
      object.type === "table"
        ? db.query<ColumnInfo, []>(tableInfoStatement(object.name)).all()
        : null,
  }));
}

function runRemoteQuery(
  command: string,
  label: string,
): Record<string, unknown>[] {
  const remote = spawnSync(
    "bunx",
    [
      "wrangler",
      "d1",
      "execute",
      "friendcheck-prod",
      "--remote",
      "--env",
      "production",
      "--json",
      "--command",
      command,
    ],
    {
      encoding: "utf8",
      env: process.env,
      maxBuffer: 10 * 1024 * 1024,
    },
  );

  if (remote.error) {
    throw new Error(
      `Could not start Wrangler for ${label}: ${remote.error.message}`,
    );
  }
  if (remote.status !== 0) {
    console.error(
      `Wrangler query failed (${label}); exit status: ${remote.status ?? "unknown"}.`,
    );
    if (remote.signal) console.error(`Wrangler signal: ${remote.signal}`);
    if (remote.stdout.trim()) {
      console.error("Wrangler stdout (diagnostic output):");
      process.stderr.write(remote.stdout);
    }
    if (remote.stderr.trim()) {
      console.error("Wrangler stderr:");
      process.stderr.write(remote.stderr);
    }
    if (!remote.stdout.trim() && !remote.stderr.trim()) {
      console.error("Wrangler returned no stdout or stderr.");
    }
    throw new Error(`Remote read-only D1 query failed: ${label}.`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(remote.stdout);
  } catch {
    throw new Error(
      `Wrangler returned invalid JSON for ${label}; refusing to infer schema state.`,
    );
  }

  const rows = extractD1Rows(payload);
  if (rows.length === 0) {
    throw new Error(
      `Wrangler JSON contained no result rows for ${label}; refusing to pass.`,
    );
  }
  return rows;
}

function readRemoteSchema(): SchemaObject[] {
  const objects = runRemoteQuery(objectQuery, "sqlite_master inventory")
    .map((row) => {
      if (
        typeof row.type !== "string" ||
        typeof row.name !== "string" ||
        typeof row.tbl_name !== "string" ||
        (row.sql !== null && typeof row.sql !== "string")
      ) {
        throw new Error(
          "Production sqlite_master returned an invalid schema-object row.",
        );
      }
      return {
        type: row.type,
        name: row.name,
        tbl_name: row.tbl_name,
        sql: row.sql as string | null,
      };
    })
    .filter(isApplicationSchemaObject);

  return objects.map((object) => ({
    ...object,
    columns:
      object.type === "table"
        ? runRemoteQuery(
            tableInfoStatement(object.name),
            `table_info for ${object.name}`,
          ).map((row) => {
            if (
              typeof row.name !== "string" ||
              typeof row.type !== "string" ||
              typeof row.notnull !== "number" ||
              (row.dflt_value !== null &&
                typeof row.dflt_value !== "string" &&
                typeof row.dflt_value !== "number") ||
              typeof row.pk !== "number"
            ) {
              throw new Error(
                `Production PRAGMA table_info returned an invalid column row for ${object.name}.`,
              );
            }
            return {
              name: row.name,
              type: row.type,
              notnull: row.notnull,
              dflt_value: row.dflt_value as string | number | null,
              pk: row.pk,
            };
          })
        : null,
  }));
}

function normalizeSql(sql: string | null): string | null {
  return (
    sql?.replace(/\s+/g, " ").trim().replace(/;$/, "").toLowerCase() ?? null
  );
}

function canonicalize(objects: SchemaObject[]): string {
  return JSON.stringify(
    objects
      .map((object) => ({
        type: object.type,
        name: object.name,
        tbl_name: object.tbl_name,
        sql: normalizeSql(object.sql),
        columns:
          object.columns?.map((column) => ({
            name: column.name,
            type: column.type.toUpperCase(),
            notnull: column.notnull,
            dflt_value: column.dflt_value,
            pk: column.pk,
          })) ?? null,
      }))
      .sort(
        (a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name),
      ),
  );
}

const expected = readLocalSchema();
const actual = readRemoteSchema();
const expectedCanonical = canonicalize(expected);
const actualCanonical = canonicalize(actual);

console.log(`Expected application schema objects: ${expected.length}`);
console.log(`Observed production application schema objects: ${actual.length}`);
console.log(`Expected migration files: ${migrationFiles.join(", ")}`);
console.log(
  "Remote inspection used sqlite_master plus direct PRAGMA table_info statements.",
);

if (expectedCanonical !== actualCanonical) {
  const expectedNames = new Set(
    expected.map((item) => `${item.type}:${item.name}`),
  );
  const actualNames = new Set(
    actual.map((item) => `${item.type}:${item.name}`),
  );
  const missing = [...expectedNames]
    .filter((name) => !actualNames.has(name))
    .sort();
  const unexpected = [...actualNames]
    .filter((name) => !expectedNames.has(name))
    .sort();

  console.error(
    "Production D1 schema does not match the schema produced by Development migrations.",
  );
  if (missing.length) console.error("Missing objects:", missing.join(", "));
  if (unexpected.length)
    console.error("Unexpected objects:", unexpected.join(", "));
  console.error(
    "At least one object definition or table-column definition also differs.",
  );
  process.exitCode = 1;
} else {
  console.log(
    "PASS: production tables, columns, indexes, and triggers match migrations on this Development commit.",
  );
}

db.close();
