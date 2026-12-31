import { type NextRequest, NextResponse } from "next/server";
import { getGenerationCostSummarySince } from "@/lib/db/queries/generation-jobs";
import {
  createCostAlertNotifier,
  evaluateDailyCostAlert,
  shanghaiDateKey,
} from "@/lib/music/cost-monitor";
import { getGenerationRuntimeConfig, startOfShanghaiDay } from "@/lib/music/generation-service";

/**
 * Daily AI-generation cost digest, scheduled by `vercel.json#crons` and
 * authenticated with CRON_SECRET. Read-only: summarizes today's (Asia/Shanghai)
 * generation_jobs, logs a `[cost-alert] daily_cost_digest` line and, when
 * COST_ALERT_WEBHOOK_URL is set, posts the digest. Alert-only; never blocks.
 */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const nowMs = Date.now();
  const since = startOfShanghaiDay(nowMs);
  const env = process.env;
  const config = getGenerationRuntimeConfig(env);

  let summary;
  try {
    summary = await getGenerationCostSummarySince(since);
  } catch (error) {
    console.error("[cost-digest] summary query failed", error);
    return NextResponse.json({ ok: false, error: "cost_digest_failed" }, { status: 500 });
  }

  const digest = {
    kind: "generation_cost_digest" as const,
    date: shanghaiDateKey(nowMs),
    timezone: "Asia/Shanghai",
    currency: "CNY",
    alertBudgetCny: config.dailyBudgetCny,
    alertRatio: config.costAlertRatio,
    ...summary,
  };
  const thresholdAlert = evaluateDailyCostAlert(summary, {
    dailyBudgetCny: config.dailyBudgetCny,
    alertRatio: config.costAlertRatio,
  });
  const notifier = createCostAlertNotifier({ webhookUrl: env.COST_ALERT_WEBHOOK_URL });
  await notifier.notify({
    type: "daily_cost_digest",
    severity: thresholdAlert ? "warning" : "info",
    message: `Daily generation cost digest: ${summary.totalJobs} jobs, estimated ${summary.estimatedCostCny.toFixed(2)} CNY`,
    data: digest,
  });

  return NextResponse.json({ ok: true, digest, thresholdReached: thresholdAlert !== null });
}
