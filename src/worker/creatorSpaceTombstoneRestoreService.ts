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
  let restored = 0;
  let alreadyPresent = 0;
  let ignoredNewer = 0;
  const statements: D1PreparedStatement[] = [];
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
          "SELECT id, slug, revision, deleted_at FROM quizzes WHERE id = ?1 LIMIT 1",
        )
        .bind(item.quizId)
        .first<{
          id: string;
          slug: string;
          revision: number;
          deleted_at: number | null;
        }>(),
      db
        .prepare(
          `SELECT slug, revision, deleted_at, drive_synced_at
           FROM creator_space_sync_tombstones
           WHERE space_id = ?1 AND quiz_id = ?2 LIMIT 1`,
        )
        .bind(session.spaceId, item.quizId)
        .first<TombstoneRow>(),
    ]);

    if (quiz && quiz.slug !== item.slug) {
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
    if (quiz && quiz.deleted_at === null && marker) {
      throw new AppHttpError(
        409,
        "The target Space contains both an active quiz and a deletion marker for the same ID.",
      );
    }

    if (
      quiz &&
      quiz.deleted_at !== null &&
      Number(quiz.revision) > item.revision
    ) {
      ignoredNewer += 1;
      continue;
    }
    if (
      quiz &&
      quiz.deleted_at !== null &&
      Number(quiz.revision) === item.revision &&
      Number(quiz.deleted_at) !== deletedAt
    ) {
      throw new AppHttpError(
        409,
        "A deleted quiz has the same revision but different deletion metadata.",
      );
    }

    if (quiz && quiz.deleted_at === null) {
      if (Number(quiz.revision) > item.revision) {
        ignoredNewer += 1;
        continue;
      }
      if (Number(quiz.revision) === item.revision) {
        throw new AppHttpError(
          409,
          "A quiz and its deletion marker have the same revision but different state.",
        );
      }
      statements.push(
        db
          .prepare(
            `UPDATE quizzes
             SET deleted_at = ?2, is_public = 0, is_closed = 1,
                 revision = ?3, updated_at = MAX(updated_at, ?2)
             WHERE id = ?1 AND deleted_at IS NULL AND revision < ?3`,
          )
          .bind(item.quizId, deletedAt, item.revision),
      );
      statements.push(
        db
          .prepare(
            "UPDATE creator_sessions SET revoked_at = ?2 WHERE quiz_id = ?1 AND revoked_at IS NULL",
          )
          .bind(item.quizId, now),
      );
      statements.push(
        db
          .prepare(
            `INSERT INTO creator_space_sync_tombstones (
              space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT (space_id, quiz_id) DO UPDATE SET
              slug = excluded.slug,
              revision = excluded.revision,
              deleted_at = excluded.deleted_at,
              drive_synced_at = excluded.drive_synced_at`,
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

    statements.push(
      db
        .prepare(
          `INSERT INTO creator_space_sync_tombstones (
            space_id, quiz_id, slug, revision, deleted_at, drive_synced_at
          ) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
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
    if (marker && Number(marker.revision) === item.revision) {
      alreadyPresent += 1;
    } else {
      restored += 1;
    }
  }

  if (statements.length > 0) {
    try {
      await db.batch(statements);
    } catch {
      throw new AppHttpError(
        409,
        "One or more backup deletion markers changed during restoration. Retry synchronization.",
      );
    }
  }

  return { restored, alreadyPresent, ignoredNewer };
}
