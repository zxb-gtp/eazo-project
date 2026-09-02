import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { toggleTrackLike } from "@/lib/db/queries";

/** POST /api/tracks/[id]/like — toggle like for the authenticated user. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_track" }, { status: 400 });

  try {
    const result = await toggleTrackLike(auth.user.id, id);
    if (!result) {
      return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[like] failed", err);
    return NextResponse.json({ ok: false, error: "like_failed" }, { status: 500 });
  }
}
