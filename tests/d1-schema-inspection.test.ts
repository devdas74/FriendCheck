import test from "node:test";
import assert from "node:assert/strict";
import {
  extractD1Rows,
  isApplicationSchemaObject,
  quoteSqliteIdentifier,
  tableInfoStatement,
} from "../scripts/d1-schema-inspection.ts";

test("filters SQLite, Cloudflare internal, and migration bookkeeping objects", () => {
  for (const name of [
    "sqlite_sequence",
    "sqlite_master",
    "_cf_KV",
    "d1_migrations",
    "_CF_METADATA",
    "D1_MIGRATIONS",
  ]) {
    assert.equal(isApplicationSchemaObject({ name, tbl_name: name }), false);
  }
});

test("filters indexes and triggers attached to internal tables", () => {
  assert.equal(
    isApplicationSchemaObject({ name: "internal_idx", tbl_name: "_cf_KV" }),
    false,
  );
  assert.equal(
    isApplicationSchemaObject({ name: "app_idx", tbl_name: "d1_migrations" }),
    false,
  );
});

test("keeps ordinary application tables, indexes, and triggers", () => {
  assert.equal(
    isApplicationSchemaObject({ name: "quizzes", tbl_name: "quizzes" }),
    true,
  );
  assert.equal(
    isApplicationSchemaObject({
      name: "idx_quizzes_created",
      tbl_name: "quizzes",
    }),
    true,
  );
});

test("quotes SQLite identifiers and escapes embedded double quotes", () => {
  assert.equal(quoteSqliteIdentifier("quizzes"), '"quizzes"');
  assert.equal(quoteSqliteIdentifier('odd"name'), '"odd""name"');
  assert.throws(() => quoteSqliteIdentifier(""), /cannot be empty/);
});

test("extracts rows from Wrangler D1 JSON output", () => {
  assert.deepEqual(
    extractD1Rows([{ success: true, results: [{ name: "quizzes" }] }]),
    [{ name: "quizzes" }],
  );
});

test("rejects unrecognized or empty Wrangler result envelopes", () => {
  assert.deepEqual(extractD1Rows({ success: true, meta: {} }), []);
  assert.deepEqual(extractD1Rows([{ success: true, results: [] }]), []);
});

test("uses direct PRAGMA table_info and never a table-valued PRAGMA function", () => {
  const statement = tableInfoStatement('odd"name');
  assert.equal(statement, 'PRAGMA table_info("odd""name")');
  assert.equal(statement.includes("pragma_table_info("), false);
});
