import test from "node:test";
import assert from "node:assert/strict";
import { ProviderCircuitBreaker } from "./provider-circuit-breaker";

test("closed breaker admits calls and the failure threshold opens it", () => {
  const breaker = new ProviderCircuitBreaker({ failureThreshold: 3, cooldownMs: 1000 });
  assert.equal(breaker.tryAcquire(0), true);
  breaker.recordFailure(0);
  breaker.recordFailure(10);
  assert.equal(breaker.isBlocked(20), false);
  assert.equal(breaker.snapshot(20).state, "closed");
  breaker.recordFailure(20);
  assert.equal(breaker.isBlocked(20), true);
  assert.equal(breaker.isBlocked(1019), true);
  assert.equal(breaker.tryAcquire(1019), false);
  const snap = breaker.snapshot(1020);
  assert.equal(snap.state, "half_open");
  assert.equal(snap.consecutiveFailures, 3);
  assert.equal(snap.openedUntil, 1020);
});

test("half-open probe is single-flight and success closes and resets the breaker", () => {
  const breaker = new ProviderCircuitBreaker({ failureThreshold: 1, cooldownMs: 1000 });
  assert.equal(breaker.tryAcquire(0), true);
  breaker.recordFailure(0);
  assert.equal(breaker.tryAcquire(999), false);
  assert.equal(breaker.tryAcquire(1000), true);
  assert.equal(breaker.tryAcquire(1000), false);
  breaker.recordSuccess();
  assert.equal(breaker.snapshot(1001).state, "closed");
  assert.equal(breaker.snapshot(1001).consecutiveFailures, 0);
  assert.equal(breaker.snapshot(1001).openedUntil, null);
  assert.equal(breaker.tryAcquire(1001), true);
});

test("failed half-open probe re-opens the circuit for a full cooldown", () => {
  const breaker = new ProviderCircuitBreaker({ failureThreshold: 2, cooldownMs: 5000 });
  breaker.recordFailure(0);
  breaker.recordFailure(0);
  assert.equal(breaker.tryAcquire(5000), true);
  breaker.recordFailure(5001);
  assert.equal(breaker.isBlocked(5001), true);
  assert.equal(breaker.tryAcquire(9999), false);
  assert.equal(breaker.isBlocked(10001), false);
  assert.equal(breaker.tryAcquire(10001), true);
});

test("success resets consecutive failure count before the threshold", () => {
  const breaker = new ProviderCircuitBreaker({ failureThreshold: 2, cooldownMs: 1000 });
  breaker.recordFailure(0);
  breaker.recordSuccess();
  breaker.recordFailure(2);
  assert.equal(breaker.isBlocked(3), false);
  assert.equal(breaker.snapshot(3).consecutiveFailures, 1);
});
