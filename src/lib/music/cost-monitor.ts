/** Estimated cost and alerting helpers for paid AI generation (CNY, alert-only). */

export type CostAlertType =
  | "provider_insufficient_balance"
  | "daily_cost_threshold"
  | "daily_cost_digest"
  | "finalize_retry_spike"
  | "poll_failure_spike";

export type CostAlertSeverity = "info" | "warning" | "critical";

export type CostAlert = {
  type: CostAlertType;
  severity: CostAlertSeverity;
  message: string;
  data: Record<string, unknown>;
};

/** Aggregate of generation_jobs created since a point in time (one Shanghai day). */
export type GenerationCostAggregate = {
  totalJobs: number;
  succeeded: number;
  failed: number;
  canceled: number;
  uncertain: number;
  active: number;
  /** Sum of generation_jobs.cost_estimate for the window, in CNY. */
  estimatedCostCny: number;
};

export type CostAlertConfig = {
  /** Reference daily budget, CNY. Alert-only: never blocks requests. */
  dailyBudgetCny: number;
  /** Fraction of the budget that triggers the warning (e.g. 0.8). */
  alertRatio: number;
};

export type CostAlertNotifier = {
  notify(alert: CostAlert): Promise<void>;
  notifyOnce(dedupeKey: string, alert: CostAlert): Promise<void>;
};

/** Asia/Shanghai calendar day key (YYYY-MM-DD). */
export function shanghaiDateKey(nowMs: number): string {
  return new Date(nowMs + 8 * 3_600_000).toISOString().slice(0, 10);
}

export function evaluateDailyCostAlert(
  aggregate: GenerationCostAggregate,
  config: CostAlertConfig
): CostAlert | null {
  if (!(config.dailyBudgetCny > 0)) return null;
  const thresholdCny = Math.round(config.dailyBudgetCny * config.alertRatio * 100) / 100;
  if (aggregate.estimatedCostCny < thresholdCny) return null;
  const ratioPercent = Math.round(config.alertRatio * 100);
  return {
    type: "daily_cost_threshold",
    severity: "warning",
    message: `Estimated generation cost ${aggregate.estimatedCostCny.toFixed(2)} CNY reached ${ratioPercent}% of the daily alert budget (${config.dailyBudgetCny} CNY, alert only)`,
    data: {
      currency: "CNY",
      dailyBudgetCny: config.dailyBudgetCny,
      alertRatio: config.alertRatio,
      thresholdCny,
      ...aggregate,
    },
  };
}

export type CostAlertLogger = (line: string, payload: CostAlert & { emittedAt: string }) => void;

export interface CostAlertNotifierOptions {
  webhookUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  logger?: CostAlertLogger;
  dedupeTtlMs?: number;
}

/**
 * Delivers cost alerts as structured logs and, when COST_ALERT_WEBHOOK_URL is
 * configured, as a best-effort JSON webhook POST. Alerting must never break
 * generation flows: webhook failures are swallowed and the log stays.
 */
export function createCostAlertNotifier(options: CostAlertNotifierOptions = {}): CostAlertNotifier {
  const now = options.now ?? (() => Date.now());
  const fetchImpl = options.fetchImpl ?? fetch;
  const webhookUrl = (options.webhookUrl ?? process.env.COST_ALERT_WEBHOOK_URL ?? "").trim();
  const dedupeTtlMs = options.dedupeTtlMs ?? 24 * 60 * 60 * 1000;
  const logger: CostAlertLogger =
    options.logger ??
    ((line, payload) => {
      console.warn(line, JSON.stringify(payload));
    });
  const seen = new Map<string, number>();

  async function deliver(alert: CostAlert): Promise<void> {
    const stamped = { ...alert, emittedAt: new Date(now()).toISOString() };
    try {
      logger(`[cost-alert] ${stamped.type}`, stamped);
    } catch {
      // Logging failures must not propagate.
    }
    if (!webhookUrl) return;
    try {
      await fetchImpl(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(stamped),
        signal: AbortSignal.timeout(5_000),
      });
    } catch {
      // Structured log above is the fallback when the webhook is unreachable.
    }
  }

  return {
    notify: deliver,
    async notifyOnce(dedupeKey: string, alert: CostAlert): Promise<void> {
      const nowMs = now();
      for (const [key, expiresAt] of seen) {
        if (expiresAt <= nowMs) seen.delete(key);
      }
      const existing = seen.get(dedupeKey);
      if (existing !== undefined && existing > nowMs) return;
      seen.set(dedupeKey, nowMs + dedupeTtlMs);
      await deliver(alert);
    },
  };
}
