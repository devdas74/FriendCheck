import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";

/**
 * Clone mode normally allocates fresh IDs and slugs. Once preflight has proven
 * the target is collision-free, reuse the original identity wherever it is
 * actually available. This preserves share links after complete Space loss,
 * while retaining generated identities for genuine collisions.
 */
export async function preserveAvailableCloneIdentities(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  restoreId: string,
): Promise<{ preservedIds: number; preservedSlugs: number }> {
  const job = await db
    .prepare(
      `SELECT mode, status FROM creator_space_restore_jobs
       WHERE id = ?1 AND space_id = ?2 LIMIT 1`,
    )
    .bind(restoreId, session.spaceId)
    .first<{ mode: string; status: string }>();
  if (!job) throw new AppHttpError(404, "Backup restore session not found.");
  if (job.mode !== "clone" || job.status !== "preflighted") {
    return { preservedIds: 0, preservedSlugs: 0 };
  }

  const objects = await db
    .prepare(
      `SELECT kind, source_id, source_slug, target_id, target_slug
       FROM creator_space_restore_objects
       WHERE restore_id = ?1 AND status = 'ready'
       ORDER BY sequence ASC`,
    )
    .bind(restoreId)
    .all<{
      kind: "quiz" | "question" | "attempt" | "personal_attempt";
      source_id: string;
      source_slug: string | null;
      target_id: string | null;
      target_slug: string | null;
    }>();

  let preservedIds = 0;
  let preservedSlugs = 0;
  const statements: D1PreparedStatement[] = [];

  for (const item of objects.results ?? []) {
    if (!item.target_id) {
      throw new AppHttpError(
        500,
        "A preflighted restore record has no target ID.",
      );
    }

    let idAvailable = false;
    if (item.kind === "quiz") {
      const [existing, tombstone] = await Promise.all([
        db
          .prepare("SELECT id FROM quizzes WHERE id = ?1 LIMIT 1")
          .bind(item.source_id)
          .first<{ id: string }>(),
        db
          .prepare(
            `SELECT quiz_id FROM creator_space_sync_tombstones
             WHERE space_id = ?1 AND quiz_id = ?2 LIMIT 1`,
          )
          .bind(session.spaceId, item.source_id)
          .first<{ quiz_id: string }>(),
      ]);
      idAvailable = !existing && !tombstone;
    } else if (item.kind === "question") {
      const existing = await db
        .prepare("SELECT id FROM quiz_questions WHERE id = ?1 LIMIT 1")
        .bind(item.source_id)
        .first<{ id: string }>();
      idAvailable = !existing;
    } else if (item.kind === "attempt") {
      const existing = await db
        .prepare(
          "SELECT id FROM attempts WHERE id = ?1 UNION ALL SELECT id FROM play_sessions WHERE id = ?1 LIMIT 1",
        )
        .bind(item.source_id)
        .first<{ id: string }>();
      idAvailable = !existing;
    } else {
      const existing = await db
        .prepare(
          "SELECT id FROM creator_personal_attempts WHERE id = ?1 OR (space_id = ?2 AND source_attempt_id = ?1) LIMIT 1",
        )
        .bind(item.source_id, session.spaceId)
        .first<{ id: string }>();
      idAvailable = !existing;
    }

    if (idAvailable) {
      statements.push(
        db
          .prepare(
            `UPDATE creator_space_restore_objects
             SET target_id = ?4
             WHERE restore_id = ?1 AND kind = ?2 AND source_id = ?3
               AND target_id = ?5 AND status = 'ready'`,
          )
          .bind(
            restoreId,
            item.kind,
            item.source_id,
            item.source_id,
            item.target_id,
          ),
      );
      preservedIds += 1;
    }

    if (item.kind === "quiz" && item.source_slug && item.target_slug) {
      const [existingQuiz, existingTombstone, stagedSlug] =
        await Promise.all([
          db
            .prepare("SELECT id FROM quizzes WHERE slug = ?1 LIMIT 1")
            .bind(item.source_slug)
            .first<{ id: string }>(),
          db
            .prepare(
              `SELECT quiz_id FROM creator_space_sync_tombstones
               WHERE space_id = ?1 AND slug = ?2 LIMIT 1`,
            )
            .bind(session.spaceId, item.source_slug)
            .first<{ quiz_id: string }>(),
          db
            .prepare(
              `SELECT source_id FROM creator_space_restore_objects
               WHERE restore_id = ?1 AND kind = 'quiz'
                 AND source_slug = ?2 AND source_id != ?3 LIMIT 1`,
            )
            .bind(restoreId, item.source_slug, item.source_id)
            .first<{ source_id: string }>(),
        ]);
      if (!existingQuiz && !existingTombstone && !stagedSlug) {
        statements.push(
          db
            .prepare(
              `UPDATE creator_space_restore_objects
               SET target_slug = ?4
               WHERE restore_id = ?1 AND kind = 'quiz' AND source_id = ?2
                 AND target_slug = ?3 AND status = 'ready'`,
            )
            .bind(
              restoreId,
              item.source_id,
              item.target_slug,
              item.source_slug,
            ),
        );
        preservedSlugs += 1;
      }
    }
  }

  if (statements.length > 0) {
    try {
      await db.batch(statements);
    } catch {
      throw new AppHttpError(
        409,
        "Original quiz IDs or share links became unavailable during restore. Retry the restore to generate safe replacement identities.",
      );
    }
  }

  return { preservedIds, preservedSlugs };
}
