import { z } from "zod";
import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";

const tombstonesSchema = z
  .array(
    z
      .object({
        quizId: z.string().min(1).max(128),
        slug: z.string().min(1).max(128),
        revision: z.number().int().positive(),
        deletedAt: z.string().datetime(),
      })
      .strict(),
  )
  .min(1)
  .max(25);

type QuizRow = {
  id: string;
  slug: string;
  revision: number;
  deleted_at: number | null;
  space_id: string | null;
};

type TombstoneRow = {
  slug: string;
  revision: number;
  deleted_at: number;
  drive_synced_at: number | null;
};

export async function restoreCreatorSpaceTombstones(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  rawItems: unknown,
): Promise<{ restored: number; alreadyPresent: number; ignoredNewer: number }> {
  const parsed = tombstonesSchema.safeParse(rawItems);
  if (!parsed.success) {
    throw new AppHttpError(400, "Invalid backup deletion markers.");
  }

  const ids = new Set<string>();
  const statements: D1PreparedStatement[] = [];
  const expectedChanges: Array<{ index: number; quizId: string }> = [];
  let restored = 0;
  let alreadyPresent = 0;
  let ignoredNewer = 0;
  const now = Date.now();

  for (const item of parsed.data) {
    if (ids.has(item.quizId)) {
      throw new AppHttpError(400, "Duplicate backup deletion marker.");
    }
    ids.add(item.quizId);
    const deletedAt = Date.parse(item.deletedAt);

    const [quiz, marker] = await Promise.all([
      db
        .prepare(
          `SELECT q.id, q.slug, q.revision, q.deleted_at, ownership.space_id
           FROM quizzes q
           LEFT JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
           WHERE q.id = ?1 LIMIT 1`,
        )
        .bind(item.quizId)
        .first<QuizRow>(),
      db
        .prepare(
          `SELECT slug, revision, deleted_at, drive_synced_at
           FROM creator_space_sync_tombstones
           WHERE space_id = ?1 AND quiz_id = ?2 LIMIT 1`,
        )
        .bind(session.spaceId, item.quizId)
        .first<TombstoneRow>(),
    ]);

    const ownedQuiz = quiz?.space_id === session.spaceId ? quiz : null;
    if (ownedQuiz && ownedQuiz.slug !== item.slug) {
      throw new AppHttpError(
        409,
        "A backup deletion marker conflicts with a different quiz using the same ID.",
      );
    }
    if (marker && marker.slug !== item.slug) {
      throw new AppHttpError(
        409,
        "A backup deletion marker conflicts with an existing deletion record.",
      );
    }
    if (ownedQuiz && ownedQuiz.deleted_at === null && marker) {
      throw new AppHttpError(
        409,
        "The target Space contains both an active quiz and a deletion marker for the same ID.",
      );
    }

    if (
      ownedQuiz &&
      ownedQuiz.deleted_at !== null &&
      Number(ownedQuiz.revision) > item.revision
    ) {
      ignoredNewer += 1;
      continue;
    }
    if (
      ownedQuiz &&
      ownedQuiz.deleted_at !== null &&
      Number(ownedQuiz.revision) === item.revision &&
      Number(ownedQuiz.deleted_at) !== deletedAt
    ) {
      throw new AppHttpError(
        409,
        "A deleted quiz has the same revision but different deletion metadata.",
      );
    }

    if (ownedQuiz && ownedQuiz.deleted_at === null) {
      if (Number(ownedQuiz.revision) > item.revision) {
        ignoredNewer += 1;
        continue;
      }
      if (Number(ownedQuiz.revision) === item.revision) {
        throw new AppHttpError(
          409,
          "A quiz and its deletion marker have the same revision but different state.",
        );
      }

      const updateIndex = statements.length;
      statements.push(
        db
          .prepare(
            `UPDATE quizzes
             SET deleted_at = ?2, is_public = 0, is_closed = 1,
                 revision = ?3, updated_at = MAX(updated_at, ?2)
             WHERE id = ?1 AND revision = ?4 AND deleted_at IS NULL
               AND EXISTS (
                 SELECT 1 FROM quiz_space_ownership
                 WHERE quiz_id = ?1 AND space_id = ?5
               )`,
          )
          .bind(
            item.quizId,
            deletedAt,
            item.revision,
            Number(ownedQuiz.revision),
            session.spaceId,
          ),
      );
      statements.push(
        db
          .prepare(
            `UPDATE creator_sessions
             SET revoked_at = ?2
             WHERE quiz_id = ?1 AND revoked_at IS NULL
               AND EXISTS (
                 SELECT 1 FROM quizzes q
                 INNER JOIN quiz_space_ownership ownership
                   ON ownership.quiz_id = q.id
                 WHERE q.id = ?1 AND q.deleted_at = ?3
                   AND q.revision = ?4 AND ownership.space_id = ?5
               )`,
          )
          .bind(item.quizId, now, deletedAt, item.revision, session.spaceId),
      );
      const markerIndex = statements.length;
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_sync_tombstones (
              space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
            )
            SELECT ?1, ?2, ?3, ?4, ?5, ?6
            WHERE EXISTS (
              SELECT 1 FROM quizzes q
              INNER JOIN quiz_space_ownership ownership
                ON ownership.quiz_id = q.id
              WHERE q.id = ?2 AND q.deleted_at = ?5
                AND q.revision = ?4 AND ownership.space_id = ?1
            )
            ON CONFLICT (space_id, quiz_id) DO UPDATE SET
              slug = excluded.slug,
              revision = excluded.revision,
              deleted_at = excluded.deleted_at,
              drive_synced_at = excluded.drive_synced_at
            WHERE excluded.revision >= creator_space_sync_tombstones.revision`,
          )
          .bind(
            session.spaceId,
            item.quizId,
            item.slug,
            item.revision,
            deletedAt,
            now,
          ),
      );
      expectedChanges.push(
        { index: updateIndex, quizId: item.quizId },
        { index: markerIndex, quizId: item.quizId },
      );
      restored += 1;
      continue;
    }

    if (marker && Number(marker.revision) > item.revision) {
      ignoredNewer += 1;
      continue;
    }
    if (
      marker &&
      Number(marker.revision) === item.revision &&
      Number(marker.deleted_at) !== deletedAt
    ) {
      throw new AppHttpError(
        409,
        "A deletion marker has the same revision but different deletion metadata.",
      );
    }

    const markerIndex = statements.length;
    const insertGuard = ownedQuiz
      ? `EXISTS (
          SELECT 1 FROM quizzes q
          INNER JOIN quiz_space_ownership ownership
            ON ownership.quiz_id = q.id
          WHERE q.id = ?2 AND q.deleted_at = ?7
            AND q.revision = ?8 AND ownership.space_id = ?1
        )`
      : `NOT EXISTS (
          SELECT 1 FROM quizzes q
          INNER JOIN quiz_space_ownership ownership ON ownership.quiz_id = q.id
          WHERE q.id = ?2 AND ownership.space_id = ?1
        )`;
    const markerSql = `
      INSERT INTO creator_space_sync_tombstones (
        space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
      )
      SELECT ?1, ?2, ?3, ?4, ?5, ?6
      WHERE ${insertGuard}
      ON CONFLICT (space_id, quiz_id) DO UPDATE SET
        slug = excluded.slug,
        revision = excluded.revision,
        deleted_at = excluded.deleted_at,
        drive_synced_at = excluded.drive_synced_at
      WHERE excluded.revision >= creator_space_sync_tombstones.revision
    `;
    const markerStatement = db.prepare(markerSql);
    statements.push(
      ownedQuiz
        ? markerStatement.bind(
            session.spaceId,
            item.quizId,
            item.slug,
            item.revision,
            deletedAt,
            now,
            ownedQuiz.deleted_at,
            Number(ownedQuiz.revision),
          )
        : markerStatement.bind(
            session.spaceId,
            item.quizId,
            item.slug,
            item.revision,
            deletedAt,
            now,
          ),
    );
    expectedChanges.push({ index: markerIndex, quizId: item.quizId });

    if (marker && Number(marker.revision) === item.revision) {
      alreadyPresent += 1;
    } else {
      restored += 1;
    }
  }

  if (statements.length > 0) {
    let results: D1Result[];
    try {
      results = await db.batch(statements);
    } catch {
      throw new AppHttpError(
        409,
        "One or more backup deletion markers changed during restoration. Retry synchronization.",
      );
    }
    for (const expected of expectedChanges) {
      if (Number(results[expected.index]?.meta?.changes ?? 0) !== 1) {
        throw new AppHttpError(
          409,
          `Deletion marker for quiz ${expected.quizId} changed during synchronization. Refresh and retry.`,
        );
      }
    }
  }

  return { restored, alreadyPresent, ignoredNewer };
}
