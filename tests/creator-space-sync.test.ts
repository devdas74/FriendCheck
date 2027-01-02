import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSameCreatorSpace,
  planCreatorSpaceSync,
  type SyncSideState,
  type VersionedSyncRecord,
  type TombstoneSyncRecord,
} from "../src/shared/creatorSpaceSync.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

function record(
  id: string,
  revision = 1,
  fingerprint = A,
): VersionedSyncRecord {
  return { id, revision, fingerprint };
}

function tombstone(
  id: string,
  revision = 2,
  fingerprint = B,
): TombstoneSyncRecord {
  return {
    ...record(id, revision, fingerprint),
    deletedAt: "2027-01-01T00:00:00.000Z",
  };
}

function state(overrides: Partial<SyncSideState> = {}): SyncSideState {
  return {
    sourceSpaceId: "test-space",
    preferences: record("preferences"),
    quizzes: [],
    tombstones: [],
    participants: [],
    personalAttempts: [],
    ...overrides,
  };
}

function decision(
  decisions: ReturnType<typeof planCreatorSpaceSync>,
  kind: string,
  id: string,
) {
  const found = decisions.find((item) => item.kind === kind && item.id === id);
  assert.ok(found, `missing ${kind} decision for ${id}`);
  return found;
}

test("production-newer and Drive-newer mutable records select the higher revision", () => {
  const decisions = planCreatorSpaceSync(
    state({ quizzes: [record("drive-newer", 4), record("prod-newer", 2)] }),
    state({ quizzes: [record("drive-newer", 3), record("prod-newer", 5)] }),
  );

  assert.equal(
    decision(decisions, "quiz", "drive-newer").direction,
    "drive_to_production",
  );
  assert.equal(
    decision(decisions, "quiz", "prod-newer").direction,
    "production_to_drive",
  );
});

test("different records newer on each side are reconciled independently", () => {
  const decisions = planCreatorSpaceSync(
    state({ quizzes: [record("a", 5), record("b", 1)] }),
    state({ quizzes: [record("a", 4), record("b", 3)] }),
  );

  assert.equal(
    decision(decisions, "quiz", "a").direction,
    "drive_to_production",
  );
  assert.equal(
    decision(decisions, "quiz", "b").direction,
    "production_to_drive",
  );
});

test("equal revision with different content is a conflict, never last-write-wins", () => {
  const decisions = planCreatorSpaceSync(
    state({ quizzes: [record("quiz", 3, A)] }),
    state({ quizzes: [record("quiz", 3, B)] }),
  );

  assert.equal(decision(decisions, "quiz", "quiz").direction, "conflict");
});

test("newer Drive tombstone prevents an older production quiz from being restored", () => {
  const decisions = planCreatorSpaceSync(
    state({ tombstones: [tombstone("quiz", 8)] }),
    state({ quizzes: [record("quiz", 7)] }),
  );

  assert.equal(
    decision(decisions, "tombstone", "quiz").direction,
    "drive_to_production",
  );
  assert.equal(
    decision(decisions, "tombstone", "quiz").reason,
    "deletion_is_newer",
  );
});

test("newer active quiz supersedes an older Drive tombstone", () => {
  const decisions = planCreatorSpaceSync(
    state({ tombstones: [tombstone("quiz", 7)] }),
    state({ quizzes: [record("quiz", 8, C)] }),
  );

  assert.equal(
    decision(decisions, "quiz", "quiz").direction,
    "production_to_drive",
  );
  assert.equal(
    decision(decisions, "quiz", "quiz").reason,
    "active_record_is_newer",
  );
});

test("a tombstone missing on the other side is propagated", () => {
  const decisions = planCreatorSpaceSync(
    state({ tombstones: [tombstone("deleted")] }),
    state(),
  );

  assert.equal(
    decision(decisions, "tombstone", "deleted").direction,
    "drive_to_production",
  );
});

test("append-only participant and personal-history records merge by stable ID", () => {
  const decisions = planCreatorSpaceSync(
    state({
      participants: [record("p1"), record("p2", 1, B)],
      personalAttempts: [record("h1")],
    }),
    state({
      participants: [record("p2", 1, B), record("p3")],
      personalAttempts: [record("h2")],
    }),
  );

  assert.equal(
    decision(decisions, "participant", "p1").direction,
    "drive_to_production",
  );
  assert.equal(decision(decisions, "participant", "p2").direction, "none");
  assert.equal(
    decision(decisions, "participant", "p3").direction,
    "production_to_drive",
  );
  assert.equal(
    decision(decisions, "personal_attempt", "h1").direction,
    "drive_to_production",
  );
  assert.equal(
    decision(decisions, "personal_attempt", "h2").direction,
    "production_to_drive",
  );
});

test("append-only ID collision with different content is protected", () => {
  const decisions = planCreatorSpaceSync(
    state({ participants: [record("attempt", 1, A)] }),
    state({ participants: [record("attempt", 1, B)] }),
  );

  assert.equal(
    decision(decisions, "participant", "attempt").direction,
    "conflict",
  );
});

test("same-version tombstones with different fingerprints are conflicts", () => {
  const decisions = planCreatorSpaceSync(
    state({ tombstones: [tombstone("quiz", 4, A)] }),
    state({ tombstones: [tombstone("quiz", 4, B)] }),
  );

  assert.equal(decision(decisions, "tombstone", "quiz").direction, "conflict");
});

test("invalid version metadata is rejected", () => {
  assert.throws(
    () =>
      planCreatorSpaceSync(
        state({ quizzes: [{ id: "bad", revision: 0, fingerprint: A }] }),
        state(),
      ),
    /invalid version metadata/i,
  );
});

test("a winning deletion prevents old participant results from being re-imported", () => {
  const decisions = planCreatorSpaceSync(
    state({
      tombstones: [tombstone("quiz", 8)],
      participants: [{ ...record("old-attempt", 1, A), quizId: "quiz" }],
    }),
    state({ quizzes: [record("quiz", 7)] }),
  );

  assert.equal(
    decisions.some((item) => item.kind === "participant"),
    false,
  );
});

test("the newer personal-history opt-out suppresses history synchronization", () => {
  const decisions = planCreatorSpaceSync(
    state({
      preferences: {
        ...record("preferences", 2),
        syncPersonalHistory: false,
      },
    }),
    state({
      preferences: {
        ...record("preferences", 1),
        syncPersonalHistory: true,
      },
      personalAttempts: [record("history-1")],
    }),
  );

  assert.equal(
    decisions.some((item) => item.kind === "personal_attempt"),
    false,
  );
});

test("the newer personal-history opt-in allows append-only history synchronization", () => {
  const decisions = planCreatorSpaceSync(
    state({
      preferences: {
        ...record("preferences", 1),
        syncPersonalHistory: false,
      },
    }),
    state({
      preferences: {
        ...record("preferences", 2),
        syncPersonalHistory: true,
      },
      personalAttempts: [record("history-1")],
    }),
  );

  assert.equal(
    decision(decisions, "personal_attempt", "history-1").direction,
    "production_to_drive",
  );
});


test("a tombstone cannot target a different quiz that reused the same ID", () => {
  const decisions = planCreatorSpaceSync(
    state({
      tombstones: [
        {
          ...tombstone("quiz", 8),
          slug: "old-share-link",
        },
      ],
    }),
    state({
      quizzes: [
        {
          ...record("quiz", 7),
          slug: "different-share-link",
        },
      ],
    }),
  );

  assert.equal(
    decision(decisions, "tombstone", "quiz").direction,
    "conflict",
  );
});


test("ordinary Drive sync requires the same Creator Space identity", () => {
  assert.doesNotThrow(() =>
    assertSameCreatorSpace("space-1", "space-1"),
  );
  assert.throws(
    () => assertSameCreatorSpace("space-1", "space-2"),
    /belongs to a different Creator Space/i,
  );
  assert.throws(
    () => assertSameCreatorSpace("", "space-2"),
    /belongs to a different Creator Space/i,
  );
});
