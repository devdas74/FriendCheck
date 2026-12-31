import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCanonicalQuizUrl,
  buildIndexNowPayload,
  INDEXNOW_KEY,
  INDEXNOW_KEY_LOCATION,
} from "../src/shared/indexnow.ts";

test("IndexNow payload uses the canonical host and published key location", () => {
  const payload = buildIndexNowPayload([
    "https://friendcheck.ai.studio/",
    "https://friendcheck.ai.studio/guides/friendship-quizzes/",
  ]);
  assert.equal(payload.host, "friendcheck.ai.studio");
  assert.equal(payload.key, INDEXNOW_KEY);
  assert.equal(payload.keyLocation, INDEXNOW_KEY_LOCATION);
  assert.equal(payload.urlList.length, 2);
});

test("IndexNow payload removes duplicate URLs", () => {
  const payload = buildIndexNowPayload([
    "https://friendcheck.ai.studio/",
    "https://friendcheck.ai.studio/",
  ]);
  assert.equal(payload.urlList.length, 1);
});

test("IndexNow rejects URLs outside the canonical HTTPS host", () => {
  assert.throws(
    () => buildIndexNowPayload(["https://example.com/private"]),
    /canonical FriendCheck host/,
  );
  assert.throws(
    () => buildIndexNowPayload(["http://friendcheck.ai.studio/"]),
    /canonical FriendCheck host/,
  );
});

test("quiz notifications use the clean canonical URL and encode the slug", () => {
  assert.equal(
    buildCanonicalQuizUrl("quiz with spaces"),
    "https://friendcheck.ai.studio/quizzes/quiz%20with%20spaces/",
  );
});

test("IndexNow key meets the documented character and length constraints", () => {
  assert.match(INDEXNOW_KEY, /^[A-Za-z0-9-]{8,128}$/);
  assert.equal(
    INDEXNOW_KEY_LOCATION,
    `https://friendcheck.ai.studio/${INDEXNOW_KEY}.txt`,
  );
});
