import test from "node:test";
import assert from "node:assert/strict";
import {
  createCostAlertNotifier,
  evaluateDailyCostAlert,
  shanghaiDateKey,
  type CostAlert,
  type GenerationCostAggregate,
} from "./cost-monitor";

const emptyAggregate: GenerationCostAggregate = {
  totalJobs: 0,
  succeeded: 0,
  failed: 0,
  canceled: 0,
  uncertain: 0,
  active: 0,
  estimatedCostCny: 0,
};

test("daily cost alert fires at or above budget × ratio and stays quiet below it", () => {
  const config = { dailyBudgetCny: 50, alertRatio: 0.8 };

  const below = evaluateDailyCostAlert({ ...emptyAggregate, totalJobs: 199, estimatedCostCny: 39.8 }, config);
  assert.equal(below, null);

  const atThreshold = evaluateDailyCostAlert({ ...emptyAggregate, totalJobs: 200, estimatedCostCny: 40 }, config);
  assert.ok(atThreshold);
  assert.equal(atThreshold.type, "daily_cost_threshold");
  assert.equal(atThreshold.severity, "warning");
  assert.equal(atThreshold.data.thresholdCny, 40);
  assert.equal(atThreshold.data.currency, "CNY");
  assert.equal(atThreshold.data.estimatedCostCny, 40);

  const above = evaluateDailyCostAlert({ ...emptyAggregate, totalJobs: 250, estimatedCostCny: 50 }, config);
  assert.ok(above);
});

test("daily cost alert rounds the threshold to cents and can be disabled", () => {
  const alert = evaluateDailyCostAlert(
    { ...emptyAggregate, totalJobs: 3, estimatedCostCny: 0.6 },
    { dailyBudgetCny: 0.75, alertRatio: 0.8 }
  );
  assert.ok(alert);
  assert.equal(alert.data.thresholdCny, 0.6);

  const disabled = evaluateDailyCostAlert(
    { ...emptyAggregate, totalJobs: 1000, estimatedCostCny: 200 },
    { dailyBudgetCny: 0, alertRatio: 0.8 }
  );
  assert.equal(disabled, null);
});

test("shanghaiDateKey rolls over at Shanghai midnight", () => {
  assert.equal(shanghaiDateKey(Date.parse("2026-12-31T15:59:59Z")), "2026-12-31");
  assert.equal(shanghaiDateKey(Date.parse("2026-12-31T16:00:00Z")), "2027-01-01");
});

test("notifier logs alerts and posts JSON to the configured webhook", async () => {
  const logged: Array<{ line: string; payload: CostAlert }> = [];
  const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    posted.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  const notifier = createCostAlertNotifier({
    webhookUrl: "https://hooks.example.test/cost",
    fetchImpl,
    now: () => Date.parse("2026-12-31T01:00:00Z"),
    logger: (line, payload) => logged.push({ line, payload }),
  });

  await notifier.notify({
    type: "provider_insufficient_balance",
    severity: "critical",
    message: "balance exhausted",
    data: { stage: "create" },
  });

  assert.equal(logged.length, 1);
  assert.equal(logged[0].line, "[cost-alert] provider_insufficient_balance");
  assert.equal(logged[0].payload.emittedAt, "2026-12-31T01:00:00.000Z");
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, "https://hooks.example.test/cost");
  assert.equal(posted[0].body.type, "provider_insufficient_balance");
});

test("notifier swallows webhook failures and dedupes notifyOnce keys", async () => {
  const logged: string[] = [];
  let webhookCalls = 0;
  const fetchImpl = (async () => {
    webhookCalls += 1;
    throw new Error("webhook unreachable");
  }) as typeof fetch;
  let nowMs = Date.parse("2026-12-31T01:00:00Z");
  const notifier = createCostAlertNotifier({
    webhookUrl: "https://hooks.example.test/cost",
    fetchImpl,
    now: () => nowMs,
    logger: (line) => logged.push(line),
    dedupeTtlMs: 60_000,
  });
  const alert: CostAlert = {
    type: "daily_cost_threshold",
    severity: "warning",
    message: "threshold reached",
    data: {},
  };

  await notifier.notifyOnce("daily:2026-12-31", alert);
  await notifier.notifyOnce("daily:2026-12-31", alert);
  assert.equal(logged.length, 1);
  assert.equal(webhookCalls, 1);

  nowMs += 61_000;
  await notifier.notifyOnce("daily:2026-12-31", alert);
  assert.equal(logged.length, 2);
  assert.equal(webhookCalls, 2);
});

test("notifier works with logging only when no webhook is configured", async () => {
  const logged: string[] = [];
  const notifier = createCostAlertNotifier({
    webhookUrl: "",
    logger: (line) => logged.push(line),
  });
  await notifier.notify({
    type: "daily_cost_digest",
    severity: "info",
    message: "digest",
    data: {},
  });
  assert.deepEqual(logged, ["[cost-alert] daily_cost_digest"]);
});
