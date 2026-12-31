import { purgeExpiredDeletedQuizzes } from "./quizService.ts";
import { cleanupExpiredRateLimits } from "./rateLimit.ts";

interface CleanupEnv {
  DB: D1Database;
}

export async function runScheduledCleanup(db: D1Database): Promise<{ quizzes: number; rateLimits: number }> {
  const quizzes = await purgeExpiredDeletedQuizzes(db);
  const rateLimits = await cleanupExpiredRateLimits(db);
  console.info(`Scheduled FriendCheck cleanup completed: ${quizzes} expired quiz(es), ${rateLimits} expired rate-limit row(s).`);
  return { quizzes, rateLimits };
}

export default {
  async scheduled(_controller: ScheduledController, env: CleanupEnv): Promise<void> {
    await runScheduledCleanup(env.DB);
  },
};
