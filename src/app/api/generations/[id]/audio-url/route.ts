import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getGenerationService } from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

/** GET /api/generations/[id]/audio-url — short-lived URL for unpublished preview. */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_job" }, { status: 400 });

  try {
    const service = getGenerationService();
    const result = await service.getAudioUrl(auth.user.id, id);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations] audio-url failed", error);
    return NextResponse.json(
      { ok: false, error: "audio_unavailable" },
      { status: 500 }
    );
  }
}
