import { z } from "zod";
import { AppHttpError } from "./http.ts";
import type { AuthenticatedSpaceSession } from "./creatorSpaceService.ts";

const SYNC_LEASE_TTL_MS = 15 * 60 * 1000;

const leaseRequestSchema = z
  .object({ leaseId: z.string().uuid() })
  .strict();

export async function acquireCreatorSpaceSyncLease(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  raw: unknown,
): Promise<{ leaseId: string; expiresAt: string }> {
  const parsed = leaseRequestSchema.safeParse(raw);
  if (!parsed.success) throw new AppHttpError(400, "Invalid sync lease request.");
  const now = Date.now();
  const expiresAt = now + SYNC_LEASE_TTL_MS;
  await db
    .prepare(
      `INSERT INTO creator_space_sync_leases (
        space_id, lease_id, device_id, acquired_at, expires_at
      ) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (space_id) DO UPDATE SET
        lease_id = excluded.lease_id,
        device_id = excluded.device_id,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at
      WHERE creator_space_sync_leases.expires_at <= ?4`,
    )
    .bind(session.spaceId, parsed.data.leaseId, session.deviceId, now, expiresAt)
    .run();

  const current = await db
    .prepare(
      `SELECT lease_id, device_id, expires_at
       FROM creator_space_sync_leases WHERE space_id = ?1 LIMIT 1`,
    )
    .bind(session.spaceId)
    .first<{ lease_id: string; device_id: string; expires_at: number }>();
  if (
    !current ||
    current.lease_id !== parsed.data.leaseId ||
    current.device_id !== session.deviceId
  ) {
    throw new AppHttpError(
      409,
      "Another linked device is synchronizing this Creator Space. Retry after it finishes.",
    );
  }
  return {
    leaseId: current.lease_id,
    expiresAt: new Date(Number(current.expires_at)).toISOString(),
  };
}

export async function renewCreatorSpaceSyncLease(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  raw: unknown,
): Promise<{ leaseId: string; expiresAt: string }> {
  const parsed = leaseRequestSchema.safeParse(raw);
  if (!parsed.success) throw new AppHttpError(400, "Invalid sync lease request.");
  const now = Date.now();
  const expiresAt = now + SYNC_LEASE_TTL_MS;
  const result = await db
    .prepare(
      `UPDATE creator_space_sync_leases
       SET expires_at = ?4
       WHERE space_id = ?1 AND lease_id = ?2 AND device_id = ?3
         AND expires_at > ?5`,
    )
    .bind(
      session.spaceId,
      parsed.data.leaseId,
      session.deviceId,
      expiresAt,
      now,
    )
    .run();
  if (Number(result.meta?.changes ?? 0) !== 1) {
    throw new AppHttpError(409, "The Creator Space sync lease expired.");
  }
  return {
    leaseId: parsed.data.leaseId,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

export async function releaseCreatorSpaceSyncLease(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  raw: unknown,
): Promise<{ released: boolean }> {
  const parsed = leaseRequestSchema.safeParse(raw);
  if (!parsed.success) throw new AppHttpError(400, "Invalid sync lease request.");
  const result = await db
    .prepare(
      `DELETE FROM creator_space_sync_leases
       WHERE space_id = ?1 AND lease_id = ?2 AND device_id = ?3`,
    )
    .bind(session.spaceId, parsed.data.leaseId, session.deviceId)
    .run();
  return { released: Number(result.meta?.changes ?? 0) === 1 };
}


export async function requireActiveCreatorSpaceSyncLease(
  db: D1Database,
  session: AuthenticatedSpaceSession,
  leaseId: string,
): Promise<void> {
  const current = await db
    .prepare(
      `SELECT lease_id, device_id, expires_at
       FROM creator_space_sync_leases WHERE space_id = ?1 LIMIT 1`,
    )
    .bind(session.spaceId)
    .first<{ lease_id: string; device_id: string; expires_at: number }>();
  if (
    !current ||
    current.lease_id !== leaseId ||
    current.device_id !== session.deviceId ||
    Number(current.expires_at) <= Date.now()
  ) {
    throw new AppHttpError(
      409,
      "The Creator Space sync lease is missing or expired. Refresh sync state and retry.",
    );
  }
}
