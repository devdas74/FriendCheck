import { z } from "zod";
import {
  abortCreatorSpaceRestore,
  beginCreatorSpaceRestore,
  completeCreatorSpaceRestore,
  getActiveCreatorSpaceRestore,
  getCreatorSpaceRestoreStatus,
  preflightCreatorSpaceRestore,
  restoreCreatorSpaceAttempts,
  restoreCreatorSpacePersonalAttempts,
  restoreCreatorSpaceQuiz,
  stageCreatorSpaceRestoreManifest,
} from "../../../src/worker/creatorSpaceRestoreService.ts";
import { preserveAvailableCloneIdentities } from "../../../src/worker/creatorSpaceCloneIdentityService.ts";
import { restoreCreatorSpaceTombstones } from "../../../src/worker/creatorSpaceTombstoneRestoreService.ts";
import { requireActiveCreatorSpaceSyncLease } from "../../../src/worker/creatorSpaceSyncLeaseService.ts";
import { requireSpaceSession } from "../../../src/worker/creatorSpaceService.ts";
import type { Env } from "../../../src/worker/env.ts";
import {
  handleRouteError,
  jsonResponse,
  parseJsonBody,
  readSpaceSessionCookie,
  verifySameOrigin,
} from "../../../src/worker/http.ts";
import {
  RATE_LIMIT_RULES,
  enforcePersistentRateLimit,
} from "../../../src/worker/rateLimit.ts";

const restoreRequestSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("begin"),
      sourceSpaceId: z.string().min(1).max(128),
      expectedQuizCount: z.number().int().min(0).max(10000),
      expectedQuestionCount: z.number().int().min(0).max(100000),
      expectedAttemptCount: z.number().int().min(0).max(100000),
      expectedPersonalAttemptCount: z.number().int().min(0).max(100000),
      expectedManifestChunks: z.number().int().min(1).max(10000),
      snapshotHash: z.string().regex(/^[a-f0-9]{64}$/i),
      preferences: z
        .object({
          defaultCreatorName: z.string().max(48).nullable(),
          locale: z.enum(["en", "hi"]),
          defaultIsPublic: z.boolean(),
          syncPersonalHistory: z.boolean(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("manifest"),
      restoreId: z.string().uuid(),
      chunkIndex: z.number().int().min(0).max(9999),
      items: z.array(z.unknown()).max(50),
    })
    .strict(),
  z
    .object({
      operation: z.literal("preflight"),
      restoreId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("status"),
      restoreId: z.string().uuid(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("active-status"),
    })
    .strict(),
  z
    .object({
      operation: z.literal("restore-quiz"),
      restoreId: z.string().uuid(),
      sourceQuizId: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      operation: z.literal("restore-attempts"),
      restoreId: z.string().uuid(),
      sourceQuizId: z.string().min(1).max(128),
      attempts: z.array(z.unknown()).min(1).max(25),
    })
    .strict(),
  z
    .object({
      operation: z.literal("restore-personal-history"),
      restoreId: z.string().uuid(),
      attempts: z.array(z.unknown()).min(1).max(25),
    })
    .strict(),
  z
    .object({
      operation: z.literal("restore-tombstones"),
      tombstones: z.array(z.unknown()).min(1).max(25),
      syncLeaseId: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("complete"),
      restoreId: z.string().uuid(),
      skipPreferences: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal("abort"),
      restoreId: z.string().uuid(),
    })
    .strict(),
]);

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const originError = verifySameOrigin(context.request);
  if (originError) return originError;

  const limited = await enforcePersistentRateLimit(
    context.env.DB,
    context.request,
    RATE_LIMIT_RULES.spaceBackupRestore,
  );
  if (limited) return limited;

  try {
    const session = await requireSpaceSession(
      context.env.DB,
      readSpaceSessionCookie(context.request),
    );
    const body = await parseJsonBody(context.request);
    const parsed = restoreRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonResponse(
        {
          error:
            parsed.error.issues[0]?.message ||
            "Invalid backup restore request.",
        },
        400,
      );
    }

    if (parsed.data.operation === "begin") {
      const result = await beginCreatorSpaceRestore(
        context.env.DB,
        session,
        parsed.data,
      );
      return jsonResponse(result, 201);
    }
    if (parsed.data.operation === "manifest") {
      const result = await stageCreatorSpaceRestoreManifest(
        context.env.DB,
        session,
        parsed.data.restoreId,
        parsed.data.chunkIndex,
        parsed.data.items,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "preflight") {
      const result = await preflightCreatorSpaceRestore(
        context.env.DB,
        session,
        parsed.data.restoreId,
      );
      const identityPreservation =
        result.status === "preflighted"
          ? await preserveAvailableCloneIdentities(
              context.env.DB,
              session,
              parsed.data.restoreId,
            )
          : { preservedIds: 0, preservedSlugs: 0 };
      return jsonResponse({ ...result, identityPreservation });
    }
    if (parsed.data.operation === "status") {
      const result = await getCreatorSpaceRestoreStatus(
        context.env.DB,
        session,
        parsed.data.restoreId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "active-status") {
      const result = await getActiveCreatorSpaceRestore(
        context.env.DB,
        session,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "restore-quiz") {
      const result = await restoreCreatorSpaceQuiz(
        context.env.DB,
        session,
        parsed.data.restoreId,
        parsed.data.sourceQuizId,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "restore-attempts") {
      const result = await restoreCreatorSpaceAttempts(
        context.env.DB,
        session,
        parsed.data.restoreId,
        parsed.data.sourceQuizId,
        parsed.data.attempts,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "restore-personal-history") {
      const result = await restoreCreatorSpacePersonalAttempts(
        context.env.DB,
        session,
        parsed.data.restoreId,
        parsed.data.attempts,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "restore-tombstones") {
      if (parsed.data.syncLeaseId) {
        await requireActiveCreatorSpaceSyncLease(
          context.env.DB,
          session,
          parsed.data.syncLeaseId,
        );
      }
      const result = await restoreCreatorSpaceTombstones(
        context.env.DB,
        session,
        parsed.data.tombstones,
      );
      return jsonResponse(result);
    }
    if (parsed.data.operation === "complete") {
      const result = await completeCreatorSpaceRestore(
        context.env.DB,
        session,
        parsed.data.restoreId,
        parsed.data.skipPreferences ?? false,
      );
      return jsonResponse(result);
    }
    const result = await abortCreatorSpaceRestore(
      context.env.DB,
      session,
      parsed.data.restoreId,
    );
    return jsonResponse(result);
  } catch (error) {
    return handleRouteError(error);
  }
};
