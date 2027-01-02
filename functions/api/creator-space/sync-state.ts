import { z } from "zod";
import {
  acknowledgeCreatorSpaceDriveTombstones,
  getCreatorSpaceSyncState,
} from "../../../src/worker/creatorSpaceSyncService.ts";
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
      operation: z.literal("acknowledge-drive-tombstones"),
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

    const result = await acknowledgeCreatorSpaceDriveTombstones(
      context.env.DB,
      session,
      parsed.data.tombstones,
    );
    return jsonResponse(result);
  } catch (error) {
    return handleRouteError(error);
  }
};
