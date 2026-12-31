import test from "node:test";
import assert from "node:assert/strict";
import {
  GEN_POLL_INITIAL_MS,
  GEN_POLL_MAX_MS,
  nextGenerationPollDelayMs,
} from "./poll-schedule";

test("poll delay backs off 2s → 4s → 8s and caps at 10s", () => {
  assert.equal(nextGenerationPollDelayMs(0), 2_000);
  assert.equal(nextGenerationPollDelayMs(1), 4_000);
  assert.equal(nextGenerationPollDelayMs(2), 8_000);
  assert.equal(nextGenerationPollDelayMs(3), 10_000);
  assert.equal(nextGenerationPollDelayMs(100), 10_000);
  assert.equal(GEN_POLL_INITIAL_MS, 2_000);
  assert.equal(GEN_POLL_MAX_MS, 10_000);
});

test("poll delay tolerates invalid or negative inputs", () => {
  assert.equal(nextGenerationPollDelayMs(-5), 2_000);
  assert.equal(nextGenerationPollDelayMs(Number.NaN), 2_000);
  assert.equal(nextGenerationPollDelayMs(1.9), 4_000);
});

test("a 60s generation triggers far fewer polls than a fixed 2s timer", () => {
  let elapsed = 0;
  let polls = 0;
  while (elapsed < 60_000) {
    elapsed += nextGenerationPollDelayMs(polls);
    polls += 1;
  }
  // Fixed 2s polling would issue ~30 polls; backoff keeps it under half of that.
  assert.ok(polls <= 12, `expected <= 12 polls, got ${polls}`);
});
