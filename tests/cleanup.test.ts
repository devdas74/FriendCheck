import test from "node:test";
import assert from "node:assert/strict";
import { runScheduledCleanup } from "../src/worker/cleanup.ts";

test("scheduled cleanup executes bounded expired-quiz, rate-limit, pairing, and space-session purges", async () => {
  const statements: string[] = [];
  const counts = [3, 7, 11, 5];
  const db = {
    prepare(sql: string) {
      statements.push(sql);
      const idx = statements.length - 1;
      return {
        bind() {
          return {
            async run() {
              return { meta: { changes: counts[idx] ?? 0 } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  const result = await runScheduledCleanup(db);
  assert.deepEqual(result, {
    quizzes: 3,
    rateLimits: 7,
    devicePairings: 11,
    spaceSessions: 5,
  });
  assert.equal(statements.length, 4);
  assert.match(statements[0]!, /DELETE FROM quizzes/);
  assert.match(statements[0]!, /LIMIT \?2/);
  assert.match(statements[1]!, /DELETE FROM rate_limits/);
  assert.match(statements[1]!, /LIMIT \?2/);
  assert.match(statements[2]!, /DELETE FROM device_pairings/);
  assert.match(statements[2]!, /LIMIT \?2/);
  assert.match(statements[3]!, /DELETE FROM creator_device_sessions/);
  assert.match(statements[3]!, /LIMIT \?3/);
});

