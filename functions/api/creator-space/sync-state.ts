import { z } from "zod";
import {
  acknowledgeCreatorSpaceDriveTombstones,
  getCreatorSpaceSyncState,
} from "../../../src/worker/creatorSpaceSyncService.ts";
import {
  acquireCreatorSpaceSyncLease,
  releaseCreatorSpaceSyncLease,
  renewCreatorSpaceSyncLease,
  requireActiveCreatorSpaceSyncLease,
} from "../../../src/worker/creatorSpaceSyncLeaseService.ts";
import {
  applyCreatorSpaceSyncParticipants,
  applyCreatorSpaceSyncPersonalAttempts,
  applyCreatorSpaceSyncPreferences,
  applyCreatorSpaceSyncQuiz,
  lockCreatorSpaceSyncQuiz,
} from "../../../src/worker/creatorSpaceSyncApplyService.ts";
import { requireSpaceSession } from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";

const syncRequestSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("state"),
      cursor: z
        .object({
          participantAfterId: z.string().max(128).optional(),
          personalAfterSequence: z.number().int().min(0).optional(),
          pageSize: z.number().int().min(1).max(250).optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("apply-quiz"),
      leaseId: z.string().uuid(),
      quiz: z.unknown(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("lock-quiz"),
      leaseId: z.string().uuid(),
      quizId: z.string().min(1).max(128),
      expectedRevision: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("apply-participants"),
      leaseId: z.string().uuid(),
      quizId: z.string().min(1).max(128),
      participants: z.array(z.unknown()).min(1).max(25),
    })
    .strict(),
  z
    .object({
      operation: z.literal("apply-personal-attempts"),
      leaseId: z.string().uuid(),
      attempts: z.array(z.unknown()).min(1).max(25),
    })
    .strict(),
  z
    .object({
      operation: z.literal("apply-preferences"),
      leaseId: z.string().uuid(),
      preferences: z.unknown(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("acquire-lease"),
      leaseId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("renew-lease"),
      leaseId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("release-lease"),
      leaseId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("acknowledge-drive-tombstones"),
      leaseId: z.string().uuid(),
      tombstones: z
        .array(
          z
            .object({
              quizId: z.string().min(1).max(128),
              revision: z.number().int().positive(),
            })
            .strict(),
        )
        .max(100),
    })
    .strict(),
]);

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Invalid Creator Space synchronization request.",
        },
        400,
      );
    }

    if (parsed.data.operation === "state") {
      const result = await getCreatorSpaceSyncState(
        context.env.DB,
        session,
        parsed.data.cursor ?? {},
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "apply-quiz") {
      const result = await applyCreatorSpaceSyncQuiz(
        context.env.DB,
        session,
        parsed.data.quiz,
        parsed.data.leaseId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "lock-quiz") {
      const result = await lockCreatorSpaceSyncQuiz(
        context.env.DB,
        session,
        parsed.data.quizId,
        parsed.data.expectedRevision,
        parsed.data.leaseId,
      );
      return jsonResponse({ success: true, ...result });
    }

    if (parsed.data.operation === "apply-participants") {
      const result = await applyCreatorSpaceSyncParticipants(
        context.env.DB,
        session,
        parsed.data.quizId,
        parsed.data.participants,
        parsed.data.leaseId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "apply-personal-attempts") {
      const result = await applyCreatorSpaceSyncPersonalAttempts(
        context.env.DB,
        session,
        parsed.data.attempts,
        parsed.data.leaseId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "apply-preferences") {
      const result = await applyCreatorSpaceSyncPreferences(
        context.env.DB,
        session,
        parsed.data.preferences,
        parsed.data.leaseId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "acquire-lease") {
      const result = await acquireCreatorSpaceSyncLease(
        context.env.DB,
        session,
        { leaseId: parsed.data.leaseId },
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "renew-lease") {
      const result = await renewCreatorSpaceSyncLease(context.env.DB, session, {
        leaseId: parsed.data.leaseId,
      });
      return jsonResponse(result);
    }
    if (parsed.data.operation === "release-lease") {
      const result = await releaseCreatorSpaceSyncLease(
        context.env.DB,
        session,
        { leaseId: parsed.data.leaseId },
      );
      return jsonResponse(result);
    }

    const items = parsed.data.tombstones;
    await requireActiveCreatorSpaceSyncLease(
      context.env.DB,
      session,
      parsed.data.leaseId,
    );
    if (items.length > 0) {
      const placeholders = items.map(() => "?").join(",");
      const current = await context.env.DB.prepare(
        `SELECT quiz_id, revision
           FROM creator_space_sync_tombstones
           WHERE space_id = ?1 AND quiz_id IN (${placeholders})`,
      )
        .bind(session.spaceId, ...items.map((item) => item.quizId))
        .all<{ quiz_id: string; revision: number }>();
      const revisions = new Map<string, number>(
        (current.results ?? []).map(
          (row) => [row.quiz_id, Number(row.revision)] as const,
        ),
      );
      if (items.some((item) => revisions.get(item.quizId) !== item.revision)) {
        return jsonResponse(
          {
            error:
              "One or more deletion markers changed before Drive acknowledgement.",
          },
          409,
        );
      }
    }

    const result = await acknowledgeCreatorSpaceDriveTombstones(
      context.env.DB,
      session,
      items,
    );
    return jsonResponse(result);
  } catch (error) {
    return handleRouteError(error);
  }
};
