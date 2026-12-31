import type { Env } from "../../../src/worker/env.ts";
import { jsonResponse } from "../../../src/worker/http.ts";
import { verifyDatabaseHealth } from "../../../src/worker/quizService.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  try {
    const connected = await verifyDatabaseHealth(context.env.DB);
    if (!connected) {
      return jsonResponse(
        { status: "error", error: "Database unavailable" },
        503,
      );
    }
    return jsonResponse({ status: "ok", database: "d1" });
  } catch {
    return jsonResponse(
      { status: "error", error: "Database unavailable" },
      503,
    );
  }
};
