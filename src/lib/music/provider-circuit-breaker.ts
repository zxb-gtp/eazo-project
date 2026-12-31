export type ProviderCircuitState = "closed" | "open" | "half_open";

type Awaitable<T> = T | Promise<T>;

export interface ProviderCircuitBreakerOptions {
  /** Consecutive provider-level create failures that open the circuit. */
  failureThreshold: number;
  /** How long the circuit stays open before one half-open probe is allowed. */
  cooldownMs: number;
}

export interface CircuitBreakerSnapshot {
  state: ProviderCircuitState;
  consecutiveFailures: number;
  openedUntil: number | null;
}

/**
 * Common circuit-breaker contract. In-memory implementations may return plain
 * values; database-backed implementations return promises so breaker state is
 * shared across server instances / processes.
 */
export interface CircuitBreaker {
  /** Grants one provider call slot (single-flight when half-open). */
  tryAcquire(nowMs: number): Awaitable<boolean>;
  /** Read-only: true while open (cooldown active) or a half-open probe lease is active. */
  isBlocked(nowMs: number): Awaitable<boolean>;
  recordSuccess(nowMs?: number): Awaitable<void>;
  recordFailure(nowMs: number): Awaitable<void>;
}

/**
 * In-process circuit breaker (kept synchronous for tests / local fallback).
 * Only provider-level failures (5xx / unreachable / rate limited) are passed to
 * `recordFailure`; request-level errors call `recordSuccess` because the
 * provider answered. While open, no paid create is admitted until cooldownMs
 * elapses; then exactly one half-open probe is admitted (success closes the
 * circuit, failure re-opens it for another cooldown).
 */
export class ProviderCircuitBreaker implements CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private state: ProviderCircuitState = "closed";
  private consecutiveFailures = 0;
  private openedUntil: number | null = null;
  private probeInFlight = false;

  constructor(options: ProviderCircuitBreakerOptions) {
    this.failureThreshold = Math.max(1, Math.round(options.failureThreshold));
    this.cooldownMs = Math.max(0, Math.round(options.cooldownMs));
  }

  isBlocked(now: number): boolean {
    if (this.state === "open") {
      return this.openedUntil !== null && now < this.openedUntil;
    }
    return this.state === "half_open" && this.probeInFlight;
  }

  tryAcquire(now: number): boolean {
    if (this.state === "closed") return true;
    if (this.state === "open") {
      if (this.openedUntil === null || now < this.openedUntil) return false;
      this.state = "half_open";
      this.probeInFlight = true;
      return true;
    }
    if (!this.probeInFlight) {
      this.probeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.state = "closed";
    this.consecutiveFailures = 0;
    this.openedUntil = null;
    this.probeInFlight = false;
  }

  recordFailure(now: number): void {
    this.consecutiveFailures += 1;
    if (this.state === "half_open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openedUntil = now + this.cooldownMs;
      this.probeInFlight = false;
    }
  }

  snapshot(now: number): CircuitBreakerSnapshot {
    if (this.state === "open" && this.openedUntil !== null && now >= this.openedUntil) {
      this.state = "half_open";
      this.probeInFlight = false;
    }
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      openedUntil: this.openedUntil,
    };
  }
}

/** Storage port for database-backed circuit breakers (atomic per-operation semantics). */
export interface CircuitBreakerStore {
  /** Atomically decides admission and, for half-open, acquires the probe lease. */
  acquire(input: { provider: string; now: Date; probeLeaseUntil: Date }): Promise<boolean>;
  /** Read-only open check: does not grant or extend a probe lease. */
  isBlocked(input: { provider: string; now: Date }): Promise<boolean>;
  recordSuccess(input: { provider: string; now: Date }): Promise<void>;
  recordFailure(input: {
    provider: string;
    now: Date;
    failureThreshold: number;
    cooldownMs: number;
  }): Promise<void>;
}

export interface PostgresCircuitBreakerOptions extends ProviderCircuitBreakerOptions {
  store: CircuitBreakerStore;
  provider?: string;
  /** Lease window for a half-open probe; defaults to max(cooldownMs, 90s). */
  probeLeaseMs?: number;
  /** Fallback used if the breaker store itself errors (defaults to in-memory). */
  fallback?: CircuitBreaker;
}

/**
 * Database-backed circuit breaker shared by every server instance connected to
 * the same PostgreSQL database. Falls back to an in-process breaker only if the
 * breaker store itself fails (logged, never throwing into generation flow).
 */
export class PostgresCircuitBreaker implements CircuitBreaker {
  private readonly store: CircuitBreakerStore;
  private readonly provider: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly probeLeaseMs: number;
  private readonly fallback: CircuitBreaker;

  constructor(options: PostgresCircuitBreakerOptions) {
    this.store = options.store;
    this.provider = options.provider ?? "happyshrimp";
    this.failureThreshold = Math.max(1, Math.round(options.failureThreshold));
    this.cooldownMs = Math.max(0, Math.round(options.cooldownMs));
    this.probeLeaseMs = options.probeLeaseMs ?? Math.max(this.cooldownMs, 90_000);
    this.fallback =
      options.fallback ??
      new ProviderCircuitBreaker({
        failureThreshold: this.failureThreshold,
        cooldownMs: this.cooldownMs,
      });
  }

  async tryAcquire(nowMs: number): Promise<boolean> {
    try {
      return await this.store.acquire({
        provider: this.provider,
        now: new Date(nowMs),
        probeLeaseUntil: new Date(nowMs + this.probeLeaseMs),
      });
    } catch (error) {
      console.warn("[circuit-breaker] store acquire failed, using local fallback", errorMessage(error));
      return this.fallback.tryAcquire(nowMs);
    }
  }

  async isBlocked(nowMs: number): Promise<boolean> {
    try {
      return await this.store.isBlocked({ provider: this.provider, now: new Date(nowMs) });
    } catch (error) {
      console.warn("[circuit-breaker] store isBlocked failed, using local fallback", errorMessage(error));
      return this.fallback.isBlocked(nowMs);
    }
  }

  async recordSuccess(nowMs?: number): Promise<void> {
    try {
      await this.store.recordSuccess({ provider: this.provider, now: new Date(nowMs ?? Date.now()) });
    } catch (error) {
      console.warn("[circuit-breaker] store recordSuccess failed", errorMessage(error));
      await this.fallback.recordSuccess();
    }
  }

  async recordFailure(nowMs: number): Promise<void> {
    try {
      await this.store.recordFailure({
        provider: this.provider,
        now: new Date(nowMs),
        failureThreshold: this.failureThreshold,
        cooldownMs: this.cooldownMs,
      });
    } catch (error) {
      console.warn("[circuit-breaker] store recordFailure failed, using local fallback", errorMessage(error));
      await this.fallback.recordFailure(nowMs);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : "unknown";
}
