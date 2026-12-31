import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getGenerationReadService } from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/**
 * GET /api/generations/pending — owner-scoped completed results (succeeded /
 * failed / canceled) that have not been acknowledged in-app yet.
 */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const service = getGenerationReadService();
    const rawLimit = Number(new URL(request.url).searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(MAX_LIMIT, Math.floor(rawLimit))
        : DEFAULT_LIMIT;
    const jobs = await service.listPendingResults(auth.user.id, { limit });
    return NextResponse.json({
      ok: true,
      jobs: jobs.map((job) => service.toPublicJob(job)),
    });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations/pending] failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_unavailable" },
      { status: 500 }
    );
  }
}
