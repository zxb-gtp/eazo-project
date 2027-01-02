import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { previewTrackService } from "@/lib/tracks/track-service";

/**
 * POST /api/tracks/[id]/preview — owner-only, idempotent preview confirmation.
 * Persists `previewed_at` (first timestamp wins); non-owners get 404 without
 * leaking private track existence. Public `/play` play counts are not affected.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    const result = await previewTrackService(auth.user.id, id);
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    console.error("[tracks/[id]/preview] failed", err);
    return NextResponse.json({ ok: false, error: "preview_failed" }, { status: 500 });
  }
}
