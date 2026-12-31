import { integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

export const CIRCUIT_BREAKER_PROVIDERS = ["happyshrimp"] as const;
export const CIRCUIT_BREAKER_STATES = ["closed", "open", "half_open"] as const;

/**
 * Shared provider circuit-breaker state across all server instances.
 * Keyed by provider (e.g. `happyshrimp`); accessed via a transaction-level
 * advisory lock so concurrent instances serialize state transitions.
 */
export const providerCircuitBreakers = pgTable("provider_circuit_breakers", {
  provider: varchar("provider", { length: 32 }).primaryKey(),
  state: varchar("state", { length: 16 }).notNull().default("closed"),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  openedUntil: timestamp("opened_until"),
  /** Lease expiry for the single half-open probe (recovers if the probe crashes). */
  probeExpiresAt: timestamp("probe_expires_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type ProviderCircuitBreakerRow = typeof providerCircuitBreakers.$inferSelect;
