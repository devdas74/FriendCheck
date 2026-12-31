import { jsonResponse } from "../../src/worker/http.ts";

export const onRequest: PagesFunction = async () => {
  return jsonResponse({ error: "API endpoint not found." }, 404);
};
