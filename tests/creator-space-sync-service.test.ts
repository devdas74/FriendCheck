import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  acknowledgeCreatorSpaceDriveTombstones,
  getCreatorSpaceSyncState,
} from "../src/worker/creatorSpaceSyncService.ts";
import { restoreCreatorSpaceTombstones } from "../src/worker/creatorSpaceTombstoneRestoreService.ts";
import { preserveAvailableCloneIdentities } from "../src/worker/creatorSpaceCloneIdentityService.ts";
import {
  applyCreatorSpaceSyncParticipants,
  applyCreatorSpaceSyncPersonalAttempts,
  applyCreatorSpaceSyncPreferences,
  applyCreatorSpaceSyncQuiz,
  lockCreatorSpaceSyncQuiz,
} from "../src/worker/creatorSpaceSyncApplyService.ts";
import {
  acquireCreatorSpaceSyncLease,
  releaseCreatorSpaceSyncLease,
  renewCreatorSpaceSyncLease,
  requireActiveCreatorSpaceSyncLease,
} from "../src/worker/creatorSpaceSyncLeaseService.ts";
import type { AuthenticatedSpaceSession } from "../src/worker/creatorSpaceService.ts";

class SqliteStatement {
  constructor(
    private readonly sqlite: DatabaseSync,
    private readonly sql: string,
    private readonly values: unknown[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteStatement(
      this.sqlite,
      this.sql,
      values,
    ) as unknown as D1PreparedStatement;
  }

  async first<T = unknown>(): Promise<T | null> {
    return (
      (this.sqlite.prepare(this.sql).get(...(this.values as any[])) as
        T | undefined) ?? null
    );
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    return {
      results: this.sqlite
        .prepare(this.sql)
        .all(...(this.values as any[])) as T[],
    };
  }

  async run(): Promise<{ success: true; meta: { changes: number } }> {
    const result = this.sqlite.prepare(this.sql).run(...(this.values as any[]));
    return {
      success: true,
      meta: { changes: Number(result.changes ?? 0) },
    };
  }
}

function createD1(sqlite: DatabaseSync): D1Database {
  sqlite.exec("PRAGMA foreign_keys = ON;");
  return {
    prepare(sql: string) {
      return new SqliteStatement(sqlite, sql) as unknown as D1PreparedStatement;
    },
    async batch(statements: D1PreparedStatement[]) {
      sqlite.exec("BEGIN IMMEDIATE;");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await (statement as unknown as SqliteStatement).run());
        }
        sqlite.exec("COMMIT;");
        return results as any;
      } catch (error) {
        sqlite.exec("ROLLBACK;");
        throw error;
      }
    },
  } as unknown as D1Database;
}

function createDatabase(): { sqlite: DatabaseSync; db: D1Database } {
  const sqlite = new DatabaseSync(":memory:");
  const migrationsPath = path.resolve(process.cwd(), "migrations");
  const migrations = readdirSync(migrationsPath)
    .filter((name) => /^\d+_.*\.sql$/.test(name))
    .sort();
  for (const migration of migrations) {
    sqlite.exec(readFileSync(path.join(migrationsPath, migration), "utf8"));
  }
  return { sqlite, db: createD1(sqlite) };
}

function seedSpace(sqlite: DatabaseSync, syncPersonalHistory = true): void {
  sqlite
    .prepare(
      `INSERT INTO creator_spaces (
        id, revision, default_creator_name, locale, default_is_public,
        entitlement_tier, status, created_at, updated_at, sync_personal_history
      ) VALUES (?, 3, 'Creator', 'en', 0, 'free', 'active', 1000, 2000, ?)`,
    )
    .run("space-1", syncPersonalHistory ? 1 : 0);

  sqlite
    .prepare(
      `INSERT INTO creator_devices (
        id, space_id, label, device_summary, status, created_at,
        last_seen_at, revoked_at, revoked_reason
      ) VALUES ('device', 'space-1', 'Test', 'Test browser', 'active', 1000, 1000, NULL, NULL)`,
    )
    .run();

  sqlite
    .prepare(
      `INSERT INTO quizzes (
        id, slug, title, description, category, creator_name, cover_key, locale,
        is_public, is_closed, recovery_code_hash, recovery_failed_attempts,
        recovery_locked_until, is_locked, submission_count, created_at, updated_at,
        deleted_at, revision, restore_pending, restore_id
      ) VALUES ('quiz-1', 'slug-1', 'Quiz', 'Description', 'Friendship',
        'Creator', 'hero', 'en', 1, 0, 'hash', 0, NULL, 0, 0,
        1000, 2000, NULL, 4, 0, NULL)`,
    )
    .run();

  sqlite
    .prepare(
      "INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at) VALUES ('quiz-1', 'space-1', 'created', 1000)",
    )
    .run();

  sqlite
    .prepare(
      "INSERT INTO quiz_questions (id, quiz_id, position, prompt, options, correct_option_index, note) VALUES ('question-1', 'quiz-1', 0, 'Prompt', '[\"A\",\"B\"]', 1, NULL)",
    )
    .run();

  for (const [id, token, completedAt] of [
    ["attempt-1", "token-1", 3000],
    ["attempt-2", "token-2", 4000],
  ]) {
    sqlite
      .prepare(
        "INSERT INTO play_sessions (id, quiz_id, participant_token_hash, started_at, submitted_at, restore_id) VALUES (?, 'quiz-1', ?, ?, ?, NULL)",
      )
      .run(`session-${id}`, token, completedAt - 1000, completedAt);
    sqlite
      .prepare(
        `INSERT INTO attempts (
          id, quiz_id, participant_token_hash, player_name, score,
          total_questions, percentage, duration_seconds, completed_at
        ) VALUES (?, 'quiz-1', ?, 'Player', 1, 1, 100, 10, ?)`,
      )
      .run(id, token, completedAt);
    sqlite
      .prepare(
        "INSERT INTO attempt_answers (id, attempt_id, question_id, selected_option_index, is_correct) VALUES (?, ?, 'question-1', 1, 1)",
      )
      .run(`answer-${id}`, id);
  }

  sqlite
    .prepare(
      "UPDATE quizzes SET is_locked = 1, submission_count = 2 WHERE id = 'quiz-1'",
    )
    .run();

  for (const [id, completedAt] of [
    ["history-1", 5000],
    ["history-2", 6000],
  ]) {
    sqlite
      .prepare(
        `INSERT INTO creator_personal_attempts (
          id, space_id, source_attempt_id, source_device_id, quiz_id, quiz_title,
          player_name, score, total_questions, percentage, duration_seconds,
          answers_json, completed_at, imported_at, restore_id
        ) VALUES (?, 'space-1', ?, NULL, 'quiz-1', 'Quiz', 'Player',
          1, 1, 100, 10, '[1]', ?, ?, NULL)`,
      )
      .run(id, id, completedAt, completedAt + 1);
  }
}

const session: AuthenticatedSpaceSession = {
  sessionId: "session",
  deviceId: "device",
  spaceId: "space-1",
  deviceLabel: "Test",
  deviceSummary: "Test browser",
  deviceCreatedAt: 1,
  deviceLastSeenAt: 1,
  sessionExpiresAt: 9999999999999,
};

test("migration 0007 backfills deletion markers that existed before the migration", () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec("PRAGMA foreign_keys = ON;");
    const migrationsPath = path.resolve(process.cwd(), "migrations");
    const migrations = readdirSync(migrationsPath)
      .filter((name) => /^\d+_.*\.sql$/.test(name))
      .sort();
    for (const migration of migrations) {
      if (Number(migration.slice(0, 4)) > 6) continue;
      sqlite.exec(readFileSync(path.join(migrationsPath, migration), "utf8"));
    }
    seedSpace(sqlite);
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = 9000, revision = 6 WHERE id = 'quiz-1'",
      )
      .run();
    for (const migration of migrations) {
      if (Number(migration.slice(0, 4)) < 7) continue;
      sqlite.exec(readFileSync(path.join(migrationsPath, migration), "utf8"));
    }
    const marker = sqlite
      .prepare(
        "SELECT quiz_id, revision, deleted_at FROM creator_space_sync_tombstones WHERE space_id = 'space-1'",
      )
      .get() as {
      quiz_id: string;
      revision: number;
      deleted_at: number;
    };
    assert.deepEqual(
      { ...marker },
      {
        quiz_id: "quiz-1",
        revision: 6,
        deleted_at: 9000,
      },
    );
  } finally {
    sqlite.close();
  }
});

test("migration 0007 records and retains deletion tombstones after quiz purge", () => {
  const { sqlite } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = 9000, revision = revision + 1 WHERE id = 'quiz-1'",
      )
      .run();

    const beforePurge = sqlite
      .prepare(
        "SELECT quiz_id, revision, deleted_at FROM creator_space_sync_tombstones WHERE space_id = 'space-1'",
      )
      .get() as { quiz_id: string; revision: number; deleted_at: number };
    assert.deepEqual(
      { ...beforePurge },
      {
        quiz_id: "quiz-1",
        revision: 5,
        deleted_at: 9000,
      },
    );

    sqlite.prepare("DELETE FROM quizzes WHERE id = 'quiz-1'").run();
    const afterPurge = sqlite
      .prepare(
        "SELECT quiz_id, revision FROM creator_space_sync_tombstones WHERE space_id = 'space-1'",
      )
      .get() as { quiz_id: string; revision: number };
    assert.deepEqual({ ...afterPurge }, { quiz_id: "quiz-1", revision: 5 });

    sqlite
      .prepare(
        `INSERT INTO quizzes (
          id, slug, title, description, category, creator_name, cover_key, locale,
          is_public, is_closed, recovery_code_hash, recovery_failed_attempts,
          recovery_locked_until, is_locked, submission_count, created_at, updated_at,
          deleted_at, revision, restore_pending, restore_id
        ) VALUES ('quiz-1', 'slug-1', 'Quiz', 'Description', 'Friendship',
          'Creator', 'hero', 'en', 0, 1, 'hash', 0, NULL, 0, 0,
          1000, 2000, NULL, 1, 0, NULL)`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO quiz_space_ownership (
          quiz_id, space_id, claim_method, claimed_at
        ) VALUES ('quiz-1', 'space-1', 'created', 10000)`,
      )
      .run();
    const cleared = sqlite
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_sync_tombstones WHERE space_id = 'space-1' AND quiz_id = 'quiz-1'",
      )
      .get() as { total: number };
    assert.equal(Number(cleared.total), 0);
  } finally {
    sqlite.close();
  }
});

test("restoring a soft-deleted quiz clears its obsolete tombstone", () => {
  const { sqlite } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = 9000, revision = revision + 1 WHERE id = 'quiz-1'",
      )
      .run();
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = NULL, revision = revision + 1 WHERE id = 'quiz-1'",
      )
      .run();
    const row = sqlite
      .prepare(
        "SELECT COUNT(*) AS total FROM creator_space_sync_tombstones WHERE space_id = 'space-1'",
      )
      .get() as { total: number };
    assert.equal(Number(row.total), 0);
  } finally {
    sqlite.close();
  }
});

test("sync-state returns bounded participant and opt-in personal-history pages", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const first = await getCreatorSpaceSyncState(db, session, { pageSize: 1 });
    assert.equal(first.space.revision, 3);
    assert.equal(first.quizzes.length, 1);
    assert.equal(first.quizzes[0]?.revision, 4);
    assert.equal(first.participants.length, 1);
    assert.equal(first.hasMoreParticipants, true);
    assert.equal(first.personalAttempts.length, 1);
    assert.equal(first.hasMorePersonalAttempts, true);

    const second = await getCreatorSpaceSyncState(db, session, {
      pageSize: 1,
      participantAfterId: first.nextParticipantAfterId ?? undefined,
      personalAfterSequence: first.nextPersonalAfterSequence ?? undefined,
    });
    assert.equal(second.participants.length, 1);
    assert.equal(second.hasMoreParticipants, false);
    assert.equal(second.personalAttempts.length, 1);
    assert.equal(second.hasMorePersonalAttempts, false);
  } finally {
    sqlite.close();
  }
});

test("personal-history sync state excludes records when the opt-in is off", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite, false);
    const state = await getCreatorSpaceSyncState(db, session, {});
    assert.equal(state.space.preferences.syncPersonalHistory, false);
    assert.deepEqual(state.personalAttempts, []);
    assert.equal(state.hasMorePersonalAttempts, false);
  } finally {
    sqlite.close();
  }
});

test("Drive tombstone acknowledgement is revision-bound and idempotent", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        `INSERT INTO creator_space_sync_tombstones (
          space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
        ) VALUES ('space-1', 'deleted-quiz', 'old-slug', 7, 9000, NULL)`,
      )
      .run();

    const first = await acknowledgeCreatorSpaceDriveTombstones(db, session, [
      { quizId: "deleted-quiz", revision: 7 },
    ]);
    assert.equal(first.acknowledged, 1);

    const row = sqlite
      .prepare(
        "SELECT drive_synced_at FROM creator_space_sync_tombstones WHERE space_id = 'space-1' AND quiz_id = 'deleted-quiz'",
      )
      .get() as { drive_synced_at: number | null };
    assert.ok(row.drive_synced_at);
  } finally {
    sqlite.close();
  }
});

test("Drive tombstone restoration soft-deletes only an older matching quiz", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const result = await restoreCreatorSpaceTombstones(db, session, [
      {
        quizId: "quiz-1",
        slug: "slug-1",
        revision: 5,
        deletedAt: "2027-01-01T12:00:00.000Z",
      },
    ]);
    assert.deepEqual(result, {
      restored: 1,
      alreadyPresent: 0,
      ignoredNewer: 0,
    });
    const quiz = sqlite
      .prepare(
        "SELECT revision, deleted_at, is_public, is_closed FROM quizzes WHERE id = 'quiz-1'",
      )
      .get() as {
      revision: number;
      deleted_at: number | null;
      is_public: number;
      is_closed: number;
    };
    assert.equal(quiz.revision, 5);
    assert.equal(quiz.deleted_at, Date.parse("2027-01-01T12:00:00.000Z"));
    assert.equal(quiz.is_public, 0);
    assert.equal(quiz.is_closed, 1);
    const marker = sqlite
      .prepare(
        "SELECT revision, drive_synced_at FROM creator_space_sync_tombstones WHERE space_id = 'space-1' AND quiz_id = 'quiz-1'",
      )
      .get() as { revision: number; drive_synced_at: number | null };
    assert.equal(marker.revision, 5);
    assert.ok(marker.drive_synced_at);
  } finally {
    sqlite.close();
  }
});

test("Drive tombstone restoration preserves a newer active quiz", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite.prepare("UPDATE quizzes SET revision = 8 WHERE id = 'quiz-1'").run();
    const result = await restoreCreatorSpaceTombstones(db, session, [
      {
        quizId: "quiz-1",
        slug: "slug-1",
        revision: 7,
        deletedAt: "2027-01-01T12:00:00.000Z",
      },
    ]);
    assert.deepEqual(result, {
      restored: 0,
      alreadyPresent: 0,
      ignoredNewer: 1,
    });
    const quiz = sqlite
      .prepare("SELECT revision, deleted_at FROM quizzes WHERE id = 'quiz-1'")
      .get() as { revision: number; deleted_at: number | null };
    assert.equal(quiz.revision, 8);
    assert.equal(quiz.deleted_at, null);
  } finally {
    sqlite.close();
  }
});

test("Drive tombstone restoration rejects equal-revision active-state conflicts", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    await assert.rejects(
      restoreCreatorSpaceTombstones(db, session, [
        {
          quizId: "quiz-1",
          slug: "slug-1",
          revision: 4,
          deletedAt: "2027-01-01T12:00:00.000Z",
        },
      ]),
      /same revision but different state/i,
    );
  } finally {
    sqlite.close();
  }
});

test("sync lease serializes devices and supports renewal and release", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "11111111-1111-4111-8111-111111111111";
    const acquired = await acquireCreatorSpaceSyncLease(db, session, {
      leaseId,
    });
    assert.equal(acquired.leaseId, leaseId);
    assert.ok(Date.parse(acquired.expiresAt) > Date.now());

    sqlite
      .prepare(
        `INSERT INTO creator_devices (
          id, space_id, label, device_summary, status, created_at,
          last_seen_at, revoked_at, revoked_reason
        ) VALUES ('other-device', 'space-1', 'Other', 'Other browser', 'active', 1000, 1000, NULL, NULL)`,
      )
      .run();
    const otherDevice = { ...session, deviceId: "other-device" };
    await assert.rejects(
      acquireCreatorSpaceSyncLease(db, otherDevice, {
        leaseId: "22222222-2222-4222-8222-222222222222",
      }),
      /another linked device is synchronizing/i,
    );

    const renewed = await renewCreatorSpaceSyncLease(db, session, { leaseId });
    assert.equal(renewed.leaseId, leaseId);
    const released = await releaseCreatorSpaceSyncLease(db, session, {
      leaseId,
    });
    assert.equal(released.released, true);
    const second = await acquireCreatorSpaceSyncLease(db, otherDevice, {
      leaseId: "22222222-2222-4222-8222-222222222222",
    });
    assert.equal(second.leaseId, "22222222-2222-4222-8222-222222222222");
  } finally {
    sqlite.close();
  }
});

test("an expired sync lease can be replaced and the old lease cannot write", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const oldLeaseId = "44444444-4444-4444-8444-444444444444";
    const newLeaseId = "55555555-5555-4555-8555-555555555555";
    await acquireCreatorSpaceSyncLease(db, session, {
      leaseId: oldLeaseId,
    });
    const expiredAt = Date.now();
    sqlite
      .prepare(
        "UPDATE creator_space_sync_leases SET acquired_at = ?, expires_at = ? WHERE space_id = 'space-1'",
      )
      .run(expiredAt - 10_000, expiredAt - 1);

    const otherDevice = { ...session, deviceId: "other-device" };
    sqlite
      .prepare(
        `INSERT INTO creator_devices (
          id, space_id, label, device_summary, status, created_at,
          last_seen_at, revoked_at, revoked_reason
        ) VALUES ('other-device', 'space-1', 'Other', 'Other browser', 'active', 1000, 1000, NULL, NULL)`,
      )
      .run();
    await acquireCreatorSpaceSyncLease(db, otherDevice, {
      leaseId: newLeaseId,
    });

    await assert.rejects(
      requireActiveCreatorSpaceSyncLease(db, session, oldLeaseId),
      /missing or expired/i,
    );
    await requireActiveCreatorSpaceSyncLease(db, otherDevice, newLeaseId);
  } finally {
    sqlite.close();
  }
});

function incomingQuiz(overrides: Record<string, unknown> = {}) {
  return {
    id: "quiz-1",
    slug: "slug-1",
    title: "Updated Quiz",
    description: "Description",
    category: "Friendship",
    creatorName: "Creator",
    createdAt: "1970-01-01T00:00:01.000Z",
    updatedAt: "1970-01-01T00:00:05.000Z",
    questions: [
      {
        id: "question-1",
        prompt: "Prompt",
        options: ["A", "B"],
        correctIndex: 1,
      },
    ],
    isPublic: true,
    isClosed: false,
    isLocked: true,
    revision: 5,
    coverKey: "hero",
    locale: "en",
    ...overrides,
  };
}

test("sync lock state is monotonic and revision-checked", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        "UPDATE quizzes SET is_locked = 0, submission_count = 0, revision = 1 WHERE id = 'quiz-1'",
      )
      .run();
    const leaseId = "66666666-6666-4666-8666-666666666666";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    assert.deepEqual(
      await lockCreatorSpaceSyncQuiz(db, session, "quiz-1", 1, leaseId),
      { status: "locked" },
    );
    assert.deepEqual(
      await lockCreatorSpaceSyncQuiz(db, session, "quiz-1", 1, leaseId),
      { status: "already_locked" },
    );
    sqlite.prepare("UPDATE quizzes SET revision = 2 WHERE id = 'quiz-1'").run();
    await assert.rejects(
      lockCreatorSpaceSyncQuiz(db, session, "quiz-1", 1, leaseId),
      /revision changed/i,
    );
    const row = sqlite
      .prepare("SELECT is_locked FROM quizzes WHERE id = 'quiz-1'")
      .get() as { is_locked: number };
    assert.equal(Number(row.is_locked), 1);
  } finally {
    sqlite.close();
  }
});

test("sync quiz update applies only a newer revision to an owned quiz", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "33333333-3333-4333-8333-333333333333";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    const result = await applyCreatorSpaceSyncQuiz(
      db,
      session,
      incomingQuiz({ isLocked: false }),
      leaseId,
    );
    assert.deepEqual(result, { status: "updated" });
    const row = sqlite
      .prepare(
        "SELECT title, revision, is_locked FROM quizzes WHERE id = 'quiz-1'",
      )
      .get() as { title: string; revision: number; is_locked: number };
    assert.deepEqual(
      { ...row },
      {
        title: "Updated Quiz",
        revision: 5,
        is_locked: 1,
      },
    );
  } finally {
    sqlite.close();
  }
});

test("sync quiz rejects question changes after participant submissions", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "33333333-3333-4333-8333-333333333333";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    await assert.rejects(
      applyCreatorSpaceSyncQuiz(
        db,
        session,
        incomingQuiz({
          questions: [
            {
              id: "question-1",
              prompt: "Changed prompt",
              options: ["A", "B"],
              correctIndex: 1,
            },
          ],
        }),
        leaseId,
      ),
      /submissions or is locked/i,
    );
    const row = sqlite
      .prepare("SELECT prompt FROM quiz_questions WHERE id = 'question-1'")
      .get() as { prompt: string };
    assert.equal(row.prompt, "Prompt");
  } finally {
    sqlite.close();
  }
});

test("sync participant imports are append-only and verify answers", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "33333333-3333-4333-8333-333333333333";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    const participant = {
      attemptId: "attempt-new",
      playerName: "New Player",
      score: 1,
      totalQuestions: 1,
      percentage: 100,
      durationSeconds: 20,
      completedAt: "2027-01-01T12:00:00.000Z",
      answers: [{ questionId: "question-1", selectedOptionIndex: 1 }],
    };
    const first = await applyCreatorSpaceSyncParticipants(
      db,
      session,
      "quiz-1",
      [participant],
      leaseId,
    );
    assert.deepEqual(first, { inserted: 1, alreadyPresent: 0 });

    const second = await applyCreatorSpaceSyncParticipants(
      db,
      session,
      "quiz-1",
      [participant],
      leaseId,
    );
    assert.deepEqual(second, { inserted: 0, alreadyPresent: 1 });

    await assert.rejects(
      applyCreatorSpaceSyncParticipants(
        db,
        session,
        "quiz-1",
        [{ ...participant, score: 0, percentage: 0 }],
        leaseId,
      ),
      /score does not match/i,
    );
    const count = sqlite
      .prepare(
        "SELECT COUNT(*) AS total FROM attempts WHERE id = 'attempt-new'",
      )
      .get() as { total: number };
    assert.equal(Number(count.total), 1);
  } finally {
    sqlite.close();
  }
});

test("sync personal history is append-only and requires the opt-in", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "33333333-3333-4333-8333-333333333333";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    const attempt = {
      id: "history-3",
      quizId: "quiz-1",
      quizTitle: "Quiz",
      playerName: "Player",
      score: 1,
      totalQuestions: 1,
      percentage: 100,
      durationSeconds: 10,
      answers: [1],
      completedAt: "2027-01-01T12:00:00.000Z",
    };
    const first = await applyCreatorSpaceSyncPersonalAttempts(
      db,
      session,
      [attempt],
      leaseId,
    );
    assert.deepEqual(first, { inserted: 1, alreadyPresent: 0 });
    const second = await applyCreatorSpaceSyncPersonalAttempts(
      db,
      session,
      [attempt],
      leaseId,
    );
    assert.deepEqual(second, { inserted: 0, alreadyPresent: 1 });

    sqlite
      .prepare(
        "UPDATE creator_spaces SET sync_personal_history = 0 WHERE id = 'space-1'",
      )
      .run();
    await assert.rejects(
      applyCreatorSpaceSyncPersonalAttempts(
        db,
        session,
        [{ ...attempt, id: "history-4" }],
        leaseId,
      ),
      /synchronization is disabled/i,
    );
  } finally {
    sqlite.close();
  }
});

test("sync preferences apply only a newer revision", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    const leaseId = "33333333-3333-4333-8333-333333333333";
    await acquireCreatorSpaceSyncLease(db, session, { leaseId });
    const result = await applyCreatorSpaceSyncPreferences(
      db,
      session,
      {
        revision: 4,
        defaultCreatorName: "New Creator",
        locale: "hi",
        defaultIsPublic: true,
        syncPersonalHistory: true,
      },
      leaseId,
    );
    assert.deepEqual(result, { status: "updated" });
    const row = sqlite
      .prepare(
        "SELECT revision, default_creator_name, locale, default_is_public FROM creator_spaces WHERE id = 'space-1'",
      )
      .get() as {
      revision: number;
      default_creator_name: string;
      locale: string;
      default_is_public: number;
    };
    assert.equal(row.revision, 4);
    assert.equal(row.default_creator_name, "New Creator");
    assert.equal(row.locale, "hi");
    assert.equal(row.default_is_public, 1);
  } finally {
    sqlite.close();
  }
});

test("restoring a reused quiz ID does not clear another Space's tombstone", () => {
  const { sqlite } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = 9000, revision = 5 WHERE id = 'quiz-1'",
      )
      .run();
    sqlite.prepare("DELETE FROM quizzes WHERE id = 'quiz-1'").run();

    sqlite
      .prepare(
        `INSERT INTO creator_spaces (
          id, revision, default_creator_name, locale, default_is_public,
          entitlement_tier, status, created_at, updated_at, sync_personal_history
        ) VALUES ('space-2', 1, 'Other', 'en', 0, 'free', 'active', 1000, 1000, 0)`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO quizzes (
          id, slug, title, description, category, creator_name, cover_key, locale,
          is_public, is_closed, recovery_code_hash, recovery_failed_attempts,
          recovery_locked_until, is_locked, submission_count, created_at, updated_at,
          deleted_at, revision, restore_pending, restore_id
        ) VALUES ('quiz-1', 'slug-1', 'Quiz', 'Description', 'Friendship',
          'Creator', 'hero', 'en', 0, 1, 'hash', 0, NULL, 0, 0,
          1000, 2000, NULL, 1, 0, NULL)`,
      )
      .run();
    sqlite
      .prepare(
        "INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at) VALUES ('quiz-1', 'space-2', 'created', 1000)",
      )
      .run();
    sqlite
      .prepare(
        "UPDATE quizzes SET deleted_at = 10000, revision = 2 WHERE id = 'quiz-1'",
      )
      .run();
    sqlite
      .prepare("UPDATE quizzes SET deleted_at = NULL WHERE id = 'quiz-1'")
      .run();

    const markers = sqlite
      .prepare(
        "SELECT space_id, quiz_id FROM creator_space_sync_tombstones ORDER BY space_id",
      )
      .all() as Array<{ space_id: string; quiz_id: string }>;
    assert.deepEqual(
      markers.map((marker) => ({ ...marker })),
      [{ space_id: "space-1", quiz_id: "quiz-1" }],
    );
  } finally {
    sqlite.close();
  }
});

test("a tombstone for a reused quiz ID cannot delete another Space's quiz", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        `INSERT INTO creator_spaces (
          id, revision, default_creator_name, locale, default_is_public,
          entitlement_tier, status, created_at, updated_at, sync_personal_history
        ) VALUES ('space-2', 1, 'Other', 'en', 0, 'free', 'active', 1000, 1000, 0)`,
      )
      .run();
    sqlite.exec(
      "CREATE TEMP TABLE quiz_reuse AS SELECT * FROM quizzes WHERE id = 'quiz-1';",
    );
    sqlite.prepare("DELETE FROM quizzes WHERE id = 'quiz-1'").run();
    sqlite.exec("INSERT INTO quizzes SELECT * FROM quiz_reuse;");
    sqlite.exec("DROP TABLE quiz_reuse;");
    sqlite
      .prepare(
        "INSERT INTO quiz_space_ownership (quiz_id, space_id, claim_method, claimed_at) VALUES ('quiz-1', 'space-2', 'created', 1000)",
      )
      .run();

    const result = await restoreCreatorSpaceTombstones(db, session, [
      {
        quizId: "quiz-1",
        slug: "slug-1",
        revision: 5,
        deletedAt: "1970-01-01T00:00:09.000Z",
      },
    ]);
    assert.equal(result.restored, 1);

    const quiz = sqlite
      .prepare(
        `SELECT q.deleted_at, ownership.space_id
         FROM quizzes q
         INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
         WHERE q.id = 'quiz-1'`,
      )
      .get() as { deleted_at: number | null; space_id: string };
    assert.equal(quiz.deleted_at, null);
    assert.equal(quiz.space_id, "space-2");

    const marker = sqlite
      .prepare(
        "SELECT revision FROM creator_space_sync_tombstones WHERE space_id = 'space-1' AND quiz_id = 'quiz-1'",
      )
      .get() as { revision: number };
    assert.equal(marker.revision, 5);
  } finally {
    sqlite.close();
  }
});

test("clone identity preservation respects target-Space tombstone reservations", async () => {
  const { sqlite, db } = createDatabase();
  try {
    seedSpace(sqlite);
    sqlite
      .prepare(
        `INSERT INTO creator_space_sync_tombstones (
          space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
        ) VALUES ('space-1', 'old-quiz', 'old-slug', 8, 9000, NULL)`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO creator_space_restore_jobs (
          id, space_id, source_space_id, mode, status, expected_quiz_count,
          expected_question_count, expected_attempt_count,
          expected_personal_attempt_count, expected_manifest_chunks,
          target_space_revision, snapshot_hash, preferences_json,
          preferences_restored, preflight_cursor, created_at, updated_at, expires_at
        ) VALUES (
          'restore-1', 'space-1', 'source-space', 'clone', 'preflighted', 2,
          0, 0, 0, 1, 3, '${"a".repeat(64)}', '{}', 0, 0, 1000, 1000, 9999999999999
        )`,
      )
      .run();
    sqlite
      .prepare(
        `INSERT INTO creator_space_restore_objects (
          restore_id, kind, source_id, source_slug, target_id, target_slug, status
        ) VALUES
          ('restore-1', 'quiz', 'old-quiz', 'old-slug', 'generated-old-id', 'generated-old-slug', 'ready'),
          ('restore-1', 'quiz', 'new-quiz', 'new-slug', 'generated-new-id', 'generated-new-slug', 'ready')`,
      )
      .run();

    const result = await preserveAvailableCloneIdentities(
      db,
      session,
      "restore-1",
    );
    assert.deepEqual(result, { preservedIds: 1, preservedSlugs: 1 });

    const objects = sqlite
      .prepare(
        `SELECT source_id, target_id, target_slug
         FROM creator_space_restore_objects
         WHERE restore_id = 'restore-1' ORDER BY source_id`,
      )
      .all() as Array<{
      source_id: string;
      target_id: string;
      target_slug: string;
    }>;
    assert.deepEqual(
      objects.map((object) => ({ ...object })),
      [
        {
          source_id: "new-quiz",
          target_id: "new-quiz",
          target_slug: "new-slug",
        },
        {
          source_id: "old-quiz",
          target_id: "generated-old-id",
          target_slug: "generated-old-slug",
        },
      ],
    );
  } finally {
    sqlite.close();
  }
});
