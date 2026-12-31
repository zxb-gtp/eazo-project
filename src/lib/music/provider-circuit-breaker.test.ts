import test from "node:test";
import assert from "node:assert/strict";
import { PostgresCircuitBreaker, ProviderCircuitBreaker, type CircuitBreakerStore } from "./provider-circuit-breaker";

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

/** Shared in-memory store modelling one shared PostgreSQL row per provider. */
function makeSharedStore() {
  const rows = new Map<
    string,
    { state: string; consecutiveFailures: number; openedUntil: Date | null; probeExpiresAt: Date | null }
  >();
  const store: CircuitBreakerStore = {
    async acquire({ provider, now, probeLeaseUntil }) {
      const row = rows.get(provider);
      if (!row || row.state === "closed") {
        if (!row) rows.set(provider, { state: "closed", consecutiveFailures: 0, openedUntil: null, probeExpiresAt: null });
        return true;
      }
      if (row.state === "open") {
        if (!(row.openedUntil !== null && now.getTime() >= row.openedUntil.getTime())) return false;
        row.state = "half_open";
        row.probeExpiresAt = probeLeaseUntil;
        return true;
      }
      if (!(row.probeExpiresAt === null || now.getTime() >= row.probeExpiresAt.getTime())) return false;
      row.probeExpiresAt = probeLeaseUntil;
      return true;
    },
    async isBlocked({ provider, now }) {
      const row = rows.get(provider);
      if (!row || row.state === "closed") return false;
      if (row.state === "open") return row.openedUntil === null || now.getTime() < row.openedUntil.getTime();
      return row.probeExpiresAt !== null && now.getTime() < row.probeExpiresAt.getTime();
    },
    async recordSuccess({ provider }) {
      rows.set(provider, { state: "closed", consecutiveFailures: 0, openedUntil: null, probeExpiresAt: null });
    },
    async recordFailure({ provider, now, failureThreshold, cooldownMs }) {
      const prev = rows.get(provider);
      const failures = (prev?.consecutiveFailures ?? 0) + 1;
      const open = prev?.state === "half_open" || failures >= failureThreshold;
      rows.set(provider, {
        state: open ? "open" : "closed",
        consecutiveFailures: failures,
        openedUntil: open ? new Date(now.getTime() + cooldownMs) : null,
        probeExpiresAt: null,
      });
    },
  };
  return { store, rows };
}

test("PostgresCircuitBreaker shares open state and single half-open probe across instances", async () => {
  const { store } = makeSharedStore();
  const a = new PostgresCircuitBreaker({ store, failureThreshold: 3, cooldownMs: 1000 });
  const b = new PostgresCircuitBreaker({ store, failureThreshold: 3, cooldownMs: 1000 });

  await a.recordFailure(0);
  await b.recordFailure(10);
  assert.equal(await b.isBlocked(20), false);
  await a.recordFailure(20);

  // Instance B sees the circuit opened by instance A.
  assert.equal(await b.isBlocked(20), true);
  assert.equal(await b.tryAcquire(1019), false);
  // After cooldown, only one instance gets the single half-open probe lease.
  assert.equal(await a.tryAcquire(1020), true);
  assert.equal(await b.tryAcquire(1020), false);
  assert.equal(await b.isBlocked(1020), true);

  // Failed probe re-opens the shared circuit for both instances.
  await a.recordFailure(1100);
  assert.equal(await b.isBlocked(1100), true);
  assert.equal(await b.tryAcquire(2100), true);
  await b.recordSuccess(2101);
  assert.equal(await a.isBlocked(2101), false);
  assert.equal(await a.tryAcquire(2101), true);
});

test("PostgresCircuitBreaker recovers when a half-open probe lease expires", async () => {
  const { store } = makeSharedStore();
  const a = new PostgresCircuitBreaker({
    store,
    failureThreshold: 1,
    cooldownMs: 1000,
    probeLeaseMs: 500,
  });
  const b = new PostgresCircuitBreaker({
    store,
    failureThreshold: 1,
    cooldownMs: 1000,
    probeLeaseMs: 500,
  });
  await a.recordFailure(0);
  assert.equal(await a.tryAcquire(1000), true);
  // Simulate crashed probe: before lease expiry B is still blocked, after expiry B can probe.
  assert.equal(await b.tryAcquire(1499), false);
  assert.equal(await b.tryAcquire(1500), true);
});

test("PostgresCircuitBreaker falls back to local breaker if store throws", async () => {
  const failingStore: CircuitBreakerStore = {
    acquire: () => Promise.reject(new Error("db down")),
    isBlocked: () => Promise.reject(new Error("db down")),
    recordSuccess: () => Promise.reject(new Error("db down")),
    recordFailure: () => Promise.reject(new Error("db down")),
  };
  const b = new PostgresCircuitBreaker({
    store: failingStore,
    failureThreshold: 2,
    cooldownMs: 1000,
  });
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await b.tryAcquire(0), true);
    await b.recordFailure(0);
    assert.equal(await b.isBlocked(10), false);
    await b.recordFailure(20);
    assert.equal(await b.isBlocked(20), true);
    assert.equal(await b.tryAcquire(20), false);
    await b.recordSuccess(30);
    assert.equal(await b.tryAcquire(30), true);
  } finally {
    console.warn = origWarn;
  }
});
