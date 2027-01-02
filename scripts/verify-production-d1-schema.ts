import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

type SchemaObject = {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
  columns: Array<{
    name: string;
    type: string;
    notnull: number;
    dflt_value: string | number | null;
    pk: number;
  }> | null;
};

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
  const sql = await readFile(join(migrationsDir, file), "utf8");
  db.exec(sql);
}

const schemaQuery = `
  SELECT json_group_array(
    json_object(
      'type', m.type,
      'name', m.name,
      'tbl_name', m.tbl_name,
      'sql', m.sql,
      'columns', CASE
        WHEN m.type = 'table' THEN (
          SELECT json_group_array(
            json_object(
              'name', p.name,
              'type', p.type,
              'notnull', p."notnull",
              'dflt_value', p.dflt_value,
              'pk', p.pk
            )
          )
          FROM (
            SELECT name, type, "notnull", dflt_value, pk
            FROM pragma_table_info(m.name)
            ORDER BY cid
          ) AS p
        )
        ELSE NULL
      END
    )
  ) AS schema_json
  FROM sqlite_master AS m
  WHERE m.name NOT LIKE 'sqlite_%'
    AND m.name != 'd1_migrations'
`;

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

const expectedRow = db.query<{ schema_json: string }>(schemaQuery).get();
if (!expectedRow?.schema_json) {
  throw new Error("Could not construct the expected schema from migrations.");
}
const expected = JSON.parse(expectedRow.schema_json) as SchemaObject[];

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
    schemaQuery,
  ],
  {
    encoding: "utf8",
    env: process.env,
    maxBuffer: 10 * 1024 * 1024,
  },
);

if (remote.error) {
  throw new Error(`Could not start Wrangler: ${remote.error.message}`);
}
if (remote.status !== 0) {
  console.error(`Wrangler exited with status ${remote.status ?? "unknown"}.`);
  if (remote.signal)
    console.error(`Wrangler was terminated by signal ${remote.signal}.`);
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
  throw new Error(
    "Remote read-only schema query failed; see Wrangler diagnostics above.",
  );
}

function findSchemaJson(value: unknown): string | undefined {
  if (typeof value === "string") {
    try {
      return findSchemaJson(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findSchemaJson(item);
      if (found) return found;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.schema_json === "string") return record.schema_json;
    for (const child of Object.values(record)) {
      const found = findSchemaJson(child);
      if (found) return found;
    }
  }
  return undefined;
}

let remotePayload: unknown;
try {
  remotePayload = JSON.parse(remote.stdout);
} catch {
  throw new Error(
    "Wrangler did not return valid JSON; refusing to infer schema state.",
  );
}

const remoteSchemaJson = findSchemaJson(remotePayload);
if (!remoteSchemaJson) {
  throw new Error(
    "Wrangler JSON did not contain the schema query result; refusing to pass.",
  );
}

const actual = JSON.parse(remoteSchemaJson) as SchemaObject[];
const expectedCanonical = canonicalize(expected);
const actualCanonical = canonicalize(actual);

console.log(`Expected application schema objects: ${expected.length}`);
console.log(`Observed production application schema objects: ${actual.length}`);
console.log(`Expected migration files: ${migrationFiles.join(", ")}`);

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
