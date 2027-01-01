import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  getTrackById,
  getViewerTrackFlags,
  stripTrackSecrets,
} from "@/lib/db/queries";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET /api/tracks/[id] — single track lookup for Remix preloading and detail
 * hydration. Public for `visible` tracks (optional auth annotates `liked`,
 * `followingAuthor` and `reported`); owners can also read their own `hidden`
 * tracks so Remix from "我的" works on taken-down works. Others never see
 * hidden tracks (404 without existence leak).
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const auth = requireAuth(request);
  const viewerId = auth.ok ? auth.user.id : undefined;

  const { id } = await ctx.params;
  if (!id || !UUID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  try {
    const track = await getTrackById(id, { includeHidden: true });
    if (!track || (track.status !== "visible" && track.userId !== viewerId)) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    const { likedSet, followingAuthorSet, reportedSet } = await getViewerTrackFlags(
      [track],
      viewerId
    );
    const playback = await resolveTrackPlayback(
      {
        audioSource: track.audioSource === "ai" ? "ai" : track.audioSource === "imported" ? "imported" : "local_synth",
        audioStorageKey: track.audioStorageKey,
      },
      { storage: getAudioStorage(), ttlSec: DEFAULT_SIGNED_URL_TTL_SEC, signedUrlCache: sharedPlaybackSignedUrlCache }
    );
    return NextResponse.json(
      {
        ok: true,
        track: {
          ...stripTrackSecrets(track),
          audioUrl: (track as { audioUrl?: string | null }).audioUrl ?? playback.audioUrl,
          liked: likedSet.has(track.id),
          followingAuthor: followingAuthorSet.has(track.userId),
          reported: reportedSet.has(track.id),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tracks/[id]] get failed", err);
    return NextResponse.json({ ok: false, error: "track_unavailable" }, { status: 500 });
  }
}
