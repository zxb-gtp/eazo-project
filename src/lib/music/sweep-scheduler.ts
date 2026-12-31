/**
 * Process-local throttle for the post-request generation sweep fallback.
 * Deployments with a working cron call the sweep endpoint directly; on hosts
 * without sub-daily cron, eligible API requests trigger this throttled sweep
 * (`after()` on the server) at most once per minIntervalMs per instance, and
 * never concurrently.
 */
export interface SweepThrottleOptions {
  run: () => Promise<unknown>;
  /** Minimum time between two sweep starts on this instance. */
  minIntervalMs?: number;
  now?: () => number;
  onError?: (error: unknown) => void;
}

export interface SweepThrottle {
  /** Starts a sweep if idle and the interval elapsed. Returns true when a run was started. */
  maybeRun(): boolean;
  /** Resolves once the in-flight sweep (if any) has settled. */
  whenIdle(): Promise<void>;
}

export function createSweepThrottle(options: SweepThrottleOptions): SweepThrottle {
  const minIntervalMs = Math.max(0, Math.round(options.minIntervalMs ?? 60_000));
  const now = options.now ?? (() => Date.now());
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  let inFlight: Promise<void> | null = null;

  return {
    maybeRun() {
      if (inFlight) return false;
      const nowMs = now();
      if (nowMs - lastStartedAt < minIntervalMs) return false;
      lastStartedAt = nowMs;

      let resolveDone!: () => void;
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });
      inFlight = done;
      const finish = (error?: unknown) => {
        if (error !== undefined) options.onError?.(error);
        inFlight = null;
        resolveDone();
      };
      try {
        const result = options.run();
        Promise.resolve(result).then(
          () => finish(),
          (error) => finish(error ?? new Error("sweep failed"))
        );
      } catch (error) {
        finish(error ?? new Error("sweep failed"));
      }
      return true;
    },
    async whenIdle() {
      const current = inFlight;
      if (current) await current;
    },
  };
}
