import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db/client";
import {
  providerCircuitBreakers,
  type ProviderCircuitBreakerRow,
} from "@/lib/db/schema/provider-circuit-breaker";
import type { CircuitBreakerStore } from "@/lib/music/provider-circuit-breaker";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function withProviderLock<T>(
  provider: string,
  run: (tx: Tx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${provider}, 0))`);
    return run(tx);
  });
}

async function readRow(
  executor: Pick<Tx, "select">,
  provider: string
): Promise<ProviderCircuitBreakerRow | undefined> {
  const rows = await executor
    .select()
    .from(providerCircuitBreakers)
    .where(eq(providerCircuitBreakers.provider, provider))
    .limit(1);
  return rows[0];
}

/**
 * PostgreSQL-backed circuit-breaker store. `acquire` and `recordFailure`
 * serialize per provider with `pg_advisory_xact_lock`, so multiple Next.js
 * instances / processes connected to the same database share one state machine
 * (including single-flight half-open probes via `probe_expires_at` leases).
 */
export const drizzleCircuitBreakerStore: CircuitBreakerStore = {
  async acquire({ provider, now, probeLeaseUntil }) {
    return withProviderLock(provider, async (tx) => {
      const row = await readRow(tx, provider);
      if (!row) {
        await tx
          .insert(providerCircuitBreakers)
          .values({
            provider,
            state: "closed",
            consecutiveFailures: 0,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: providerCircuitBreakers.provider });
        return true;
      }
      if (row.state === "closed") return true;
      if (row.state === "open") {
        const cooledDown = row.openedUntil !== null && now.getTime() >= row.openedUntil.getTime();
        if (!cooledDown) return false;
        await tx
          .update(providerCircuitBreakers)
          .set({ state: "half_open", probeExpiresAt: probeLeaseUntil, updatedAt: now })
          .where(eq(providerCircuitBreakers.provider, provider));
        return true;
      }
      // half_open: grant a new probe only if the previous probe's lease expired.
      const leaseExpired = row.probeExpiresAt === null || now.getTime() >= row.probeExpiresAt.getTime();
      if (!leaseExpired) return false;
      await tx
        .update(providerCircuitBreakers)
        .set({ probeExpiresAt: probeLeaseUntil, updatedAt: now })
        .where(eq(providerCircuitBreakers.provider, provider));
      return true;
    });
  },

  async isBlocked({ provider, now }) {
    const row = await readRow(db, provider);
    if (!row || row.state === "closed") return false;
    if (row.state === "open") {
      return row.openedUntil === null || now.getTime() < row.openedUntil.getTime();
    }
    // half_open: blocked while a probe lease is still active.
    return row.probeExpiresAt !== null && now.getTime() < row.probeExpiresAt.getTime();
  },

  async recordSuccess({ provider, now }) {
    const values = {
      provider,
      state: "closed",
      consecutiveFailures: 0,
      openedUntil: null,
      probeExpiresAt: null,
      updatedAt: now,
    };
    await db
      .insert(providerCircuitBreakers)
      .values(values)
      .onConflictDoUpdate({
        target: providerCircuitBreakers.provider,
        set: {
          state: values.state,
          consecutiveFailures: values.consecutiveFailures,
          openedUntil: values.openedUntil,
          probeExpiresAt: values.probeExpiresAt,
          updatedAt: values.updatedAt,
        },
      });
  },

  async recordFailure({ provider, now, failureThreshold, cooldownMs }) {
    const threshold = Math.max(1, Math.round(failureThreshold));
    await withProviderLock(provider, async (tx) => {
      const row = await readRow(tx, provider);
      const failures = (row?.consecutiveFailures ?? 0) + 1;
      const open = row?.state === "half_open" || failures >= threshold;
      const state = open ? "open" : "closed";
      const openedUntil = open ? new Date(now.getTime() + cooldownMs) : null;
      await tx
        .insert(providerCircuitBreakers)
        .values({
          provider,
          state,
          consecutiveFailures: failures,
          openedUntil,
          probeExpiresAt: null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: providerCircuitBreakers.provider,
          set: { state, consecutiveFailures: failures, openedUntil, probeExpiresAt: null, updatedAt: now },
        });
    });
  },
};
