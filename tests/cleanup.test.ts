import test from "node:test";
import assert from "node:assert/strict";
import { runScheduledCleanup } from "../src/worker/cleanup.ts";

test("scheduled cleanup executes bounded expired-quiz and rate-limit purges", async () => {
  const statements: string[] = [];
  const db = {
    prepare(sql: string) {
      statements.push(sql);
      return { bind() { return { async run() { return { meta: { changes: statements.length === 1 ? 3 : 7 } }; } }; } };
    },
  } as unknown as D1Database;
  const result = await runScheduledCleanup(db);
  assert.deepEqual(result, { quizzes: 3, rateLimits: 7 });
  assert.equal(statements.length, 2);
  assert.match(statements[0], /DELETE FROM quizzes/);
  assert.match(statements[0], /LIMIT \?2/);
  assert.match(statements[1], /DELETE FROM rate_limits/);
  assert.match(statements[1], /LIMIT \?2/);
});
