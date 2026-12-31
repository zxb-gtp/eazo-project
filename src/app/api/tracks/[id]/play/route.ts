import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { incrementTrackPlays } from "@/lib/db/queries";

const uuidSchema = z.string().uuid();

/** POST /api/tracks/[id]/play — register a play (public counter; hidden tracks 404). */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!id) return NextResponse.json({ ok: false, error: "missing_track" }, { status: 400 });
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
  }

  try {
    const counted = await incrementTrackPlays(id);
    if (!counted) {
      return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[play] failed", err);
    return NextResponse.json({ ok: false, error: "play_failed" }, { status: 500 });
  }
}
