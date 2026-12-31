import { jsonResponse } from "../../src/worker/http.ts";

export const onRequestGet: PagesFunction = async () => {
  return jsonResponse({ status: "ok" });
};
