import {
  purgeExpiredDevicePairings,
  purgeExpiredOrRevokedSpaceSessions,
} from "./creatorSpaceService.ts";
import { purgeExpiredDeletedQuizzes } from "./quizService.ts";
import { cleanupExpiredRateLimits } from "./rateLimit.ts";

interface CleanupEnv {
  DB: D1Database;
}

export async function runScheduledCleanup(
  db: D1Database,
): Promise<{
  quizzes: number;
  rateLimits: number;
  devicePairings: number;
  spaceSessions: number;
}> {
  const quizzes = await purgeExpiredDeletedQuizzes(db);
  const rateLimits = await cleanupExpiredRateLimits(db);
  const devicePairings = await purgeExpiredDevicePairings(db);
  const spaceSessions = await purgeExpiredOrRevokedSpaceSessions(db);
  console.info(
    `Scheduled FriendCheck cleanup completed: ${quizzes} expired quiz(es), ${rateLimits} expired rate-limit row(s), ${devicePairings} expired pairing(s), ${spaceSessions} expired/revoked device session(s).`,
  );
  return { quizzes, rateLimits, devicePairings, spaceSessions };
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: CleanupEnv,
  ): Promise<void> {
    await runScheduledCleanup(env.DB);
  },
};
