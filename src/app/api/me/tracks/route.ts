import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getMyTrackStats, listMyTracks, stripTrackSecrets } from "@/lib/db/queries";
import { getMockMyTracks, previewMockEnabled } from "@/lib/preview-mock";

/** GET /api/me/tracks — the authenticated user's published tracks plus unbounded stats. */
export async function GET(request: NextRequest) {
  if (previewMockEnabled()) {
    // Public, hardcoded sample tracks for local preview only (never in production).
    const mockTracks = getMockMyTracks();
    return NextResponse.json({
      ok: true,
      tracks: mockTracks,
      stats: {
        tracks: mockTracks.length,
        likes: mockTracks.reduce((sum, t) => sum + t.likesCount, 0),
        plays: mockTracks.reduce((sum, t) => sum + t.playsCount, 0),
      },
    });
  }

  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const [tracks, stats] = await Promise.all([
      listMyTracks(auth.user.id),
      getMyTrackStats(auth.user.id),
    ]);
    return NextResponse.json({
      ok: true,
      tracks: tracks.map(stripTrackSecrets),
      stats,
    });
  } catch (err) {
    console.error("[me/tracks] failed", err);
    return NextResponse.json({ ok: false, error: "tracks_unavailable" }, { status: 500 });
  }
}
