import test from "node:test";
import assert from "node:assert/strict";
import { createSweepThrottle } from "./sweep-scheduler";

test("throttle runs at most once per interval and not while in flight", async () => {
  let nowMs = 1_000_000;
  let runs = 0;
  let release!: () => void;
  let gate = Promise.resolve();
  const errors: unknown[] = [];
  const throttle = createSweepThrottle({
    now: () => nowMs,
    minIntervalMs: 60_000,
    run: async () => {
      runs += 1;
      await gate;
    },
    onError: (error) => errors.push(error),
  });

  // First call starts a sweep; a second immediate call is throttled.
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  assert.equal(throttle.maybeRun(), true);
  assert.equal(throttle.maybeRun(), false);
  assert.equal(runs, 1);

  // After the interval elapses, an in-flight sweep still blocks a new one.
  nowMs += 120_000;
  assert.equal(throttle.maybeRun(), false);
  release();
  await throttle.whenIdle();
  assert.equal(runs, 1);

  // Once idle and past the interval, the next call starts a new sweep.
  assert.equal(throttle.maybeRun(), true);
  await throttle.whenIdle();
  assert.equal(runs, 2);
  assert.equal(errors.length, 0);

  // Within the interval nothing runs.
  nowMs += 10_000;
  assert.equal(throttle.maybeRun(), false);
  await throttle.whenIdle();
  assert.equal(runs, 2);
});

test("throttle swallows sweep errors through onError and recovers on the next interval", async () => {
  let nowMs = 0;
  let attempts = 0;
  const errors: unknown[] = [];
  const throttle = createSweepThrottle({
    now: () => nowMs,
    minIntervalMs: 60_000,
    run: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error("provider disabled");
    },
    onError: (error) => errors.push(error),
  });

  assert.equal(throttle.maybeRun(), true);
  await throttle.whenIdle();
  assert.equal(errors.length, 1);
  assert.equal((errors[0] as Error).message, "provider disabled");

  nowMs += 60_000;
  assert.equal(throttle.maybeRun(), true);
  await throttle.whenIdle();
  assert.equal(attempts, 2);
  assert.equal(errors.length, 1);
});
