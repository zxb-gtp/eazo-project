import { after, type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { countQuotaGenerationJobs } from "@/lib/db/queries/generation-jobs";
import { runThrottledGenerationSweep } from "@/lib/music/generation-runtime";
import {
  getGenerationRuntimeConfig,
  startOfShanghaiDay,
} from "@/lib/music/generation-service";

/** GET /api/generations/quota — today's generation allowance. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const config = getGenerationRuntimeConfig(process.env);
    const used = await countQuotaGenerationJobs(auth.user.id, startOfShanghaiDay(Date.now()));
    after(() => runThrottledGenerationSweep());
    return NextResponse.json({
      ok: true,
      quota: {
        limit: config.dailyLimit,
        used,
        remaining: Math.max(0, config.dailyLimit - used),
      },
      abandon: { limit: config.dailyAbandonLimit },
      cancel: { limit: config.dailyCancelLimit ?? config.dailyLimit },
      softTimeoutMs: config.softTimeoutMs,
    });
  } catch (error) {
    console.error("[generations/quota] failed", error);
    return NextResponse.json(
      { ok: false, error: "quota_unavailable" },
      { status: 500 }
    );
  }
}
