export type ProviderCircuitState = "closed" | "open" | "half_open";

export interface ProviderCircuitBreakerOptions {
  /** Consecutive provider-level create failures that open the circuit. */
  failureThreshold: number;
  /** How long the circuit stays open before one half-open probe is allowed. */
  cooldownMs: number;
}

export interface ProviderCircuitSnapshot {
  state: ProviderCircuitState;
  consecutiveFailures: number;
  openedUntil: number | null;
}

/**
 * In-process circuit breaker for paid HappyShrimp create calls.
 *
 * Only provider-level failures (5xx / unreachable / rate limited) should be
 * reported via `recordFailure`; request-level errors (invalid prompt, bad key,
 * insufficient balance) mean the provider answered and should call
 * `recordSuccess` so they never open the circuit.
 *
 * While `open`, no paid create call is allowed until `cooldownMs` elapses.
 * After the cooldown exactly one half-open probe is admitted: success closes
 * the circuit, failure re-opens it for another cooldown.
 */
export class ProviderCircuitBreaker {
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

  /** Read-only check: true while the breaker is open and its cooldown has not elapsed. */
  isBlocked(now: number): boolean {
    return this.state === "open" && this.openedUntil !== null && now < this.openedUntil;
  }

  /**
   * Grants one provider call slot. Closed breakers admit every call; an open
   * breaker admits a single half-open probe once its cooldown has elapsed and
   * rejects further callers until that probe settles.
   */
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

  /** Read-only view for diagnostics and tests (does not advance state). */
  snapshot(now: number): ProviderCircuitSnapshot {
    let state: ProviderCircuitState = this.state;
    if (state === "open" && this.openedUntil !== null && now >= this.openedUntil) {
      state = "half_open";
    }
    return {
      state,
      consecutiveFailures: this.consecutiveFailures,
      openedUntil: this.openedUntil,
    };
  }
}
