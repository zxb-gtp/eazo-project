import { type NextRequest, NextResponse } from "next/server";
import { incrementTrackPlays } from "@/lib/db/queries";

/** POST /api/tracks/[id]/play — register a play (public counter). */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_track" }, { status: 400 });

  try {
    await incrementTrackPlays(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[play] failed", err);
    return NextResponse.json({ ok: false, error: "play_failed" }, { status: 500 });
  }
}
