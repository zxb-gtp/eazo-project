import { type NextRequest, NextResponse } from "next/server";
import { getGenerationService } from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

/**
 * Background sweeper for active AI generation jobs, scheduled by
 * `vercel.json#crons` (target every 2 minutes; on hosts that reject sub-daily
 * cron, switch to a daily schedule and rely on the throttled post-request
 * sweep in the generation routes) and authenticated with CRON_SECRET.
 * Advances queued/generating jobs through the provider, finalizes stored
 * audio, fires the per-user notification port, and turns abandoned reserved
 * jobs into uncertain.
 */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const service = getGenerationService();
    const summary = await service.sweepActiveJobs();
    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generation-sweep] failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_sweep_failed" },
      { status: 500 }
    );
  }
}
