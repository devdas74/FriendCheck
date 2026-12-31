import type { Env } from "../../../src/worker/env.ts";
import { handlePublicQuizSeoRequest } from "../../../src/worker/seoHandler.ts";

export const onRequestGet: PagesFunction<Env> = async (context) => {
  return handlePublicQuizSeoRequest(context);
};
