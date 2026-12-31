import { after, type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  getGenerationService,
  runThrottledGenerationSweep,
} from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

/** GET /api/generations/[id] — owner-scoped job status, synced on demand. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_job" }, { status: 400 });

  try {
    const service = getGenerationService();
    const resume = new URL(request.url).searchParams.get("resume") === "1";
    const job = await service.getJob(auth.user.id, id, { resume });
    // Fallback for hosts without sub-daily cron: advance other active jobs off
    // the request path, throttled per server instance.
    after(() => runThrottledGenerationSweep());
    return NextResponse.json({ ok: true, job: service.toPublicJob(job) });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations] get failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_unavailable" },
      { status: 500 }
    );
  }
}
