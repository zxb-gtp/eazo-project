import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getGenerationReadService } from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

/**
 * POST /api/generations/[id]/abandon — owner abandons an unconfirmed `uncertain`
 * submission that has no providerTaskId, releasing today's quota slot subject to
 * the daily abandon-refund cap. Local-only; never calls the upstream provider.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_job" }, { status: 400 });

  try {
    const service = getGenerationReadService();
    const result = await service.abandonUncertainJob(auth.user.id, id);
    const quota = await service.getQuota(auth.user.id);
    return NextResponse.json({
      ok: true,
      job: service.toPublicJob(result.job),
      quota,
      abandon: { limit: result.abandonLimit, remaining: result.abandonRemaining },
      alreadyAbandoned: result.alreadyAbandoned,
    });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations/abandon] failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_unavailable" },
      { status: 500 }
    );
  }
}
