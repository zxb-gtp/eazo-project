import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { listMyTracks, stripTrackSecrets } from "@/lib/db/queries";

/** GET /api/me/tracks — the authenticated user's published tracks. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const tracks = await listMyTracks(auth.user.id);
    return NextResponse.json({ ok: true, tracks: tracks.map(stripTrackSecrets) });
  } catch (err) {
    console.error("[me/tracks] failed", err);
    return NextResponse.json({ ok: false, error: "tracks_unavailable" }, { status: 500 });
  }
}
