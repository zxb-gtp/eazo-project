import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { executeGenerationCancel } from "@/lib/music/cancel-http";

/**
 * POST /api/generations/[id]/cancel — cancel an owner-scoped active job.
 * Idempotent for already-canceled jobs; 409 for terminal/uncertain jobs.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const result = await executeGenerationCancel(auth.user.id, { jobId: id });
  return NextResponse.json(result.body, { status: result.status });
}
