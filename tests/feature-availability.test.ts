import test from "node:test";
import assert from "node:assert/strict";
import { getTemporarilyUnavailableApiFeature } from "../src/shared/featureAvailability.ts";

test("Creator Space API root and nested routes are unavailable", () => {
  assert.equal(
    getTemporarilyUnavailableApiFeature("/api/creator-space")?.feature,
    "creatorSpace",
  );
  assert.equal(
    getTemporarilyUnavailableApiFeature("/api/creator-space/sync-state")
      ?.feature,
    "creatorSpace",
  );
});

test("Google OAuth exchange is unavailable while Drive integration is gated", () => {
  assert.equal(
    getTemporarilyUnavailableApiFeature("/api/google/oauth-code")?.feature,
    "googleDrive",
  );
});

test("support API routes are unavailable while reports and inbox are gated", () => {
  assert.equal(
    getTemporarilyUnavailableApiFeature("/api/support/reports")?.feature,
    "supportReports",
  );
  assert.equal(
    getTemporarilyUnavailableApiFeature("/api/support/admin/reports")?.feature,
    "supportReports",
  );
});

test("core quiz APIs and public pages are not affected by launch gates", () => {
  assert.equal(getTemporarilyUnavailableApiFeature("/api/quizzes"), null);
  assert.equal(getTemporarilyUnavailableApiFeature("/api/health"), null);
  assert.equal(getTemporarilyUnavailableApiFeature("/privacy/"), null);
});
