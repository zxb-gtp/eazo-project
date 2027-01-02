import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  getTrackById,
  getViewerTrackFlags,
  stripTrackSecrets,
} from "@/lib/db/queries";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";
import { updateTrackSchema } from "@/lib/tracks/update-track";
import { updateTrackService } from "@/lib/tracks/track-service";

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
          previewed: Boolean(track.previewedAt),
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

/**
 * PATCH /api/tracks/[id] — owner-only `{ title?, visibility: 'private'|'visible' }`.
 * Non-owners 404; `hidden` cannot be made visible/private (403 `track_moderated`);
 * first public release requires `previewed_at` (409 `preview_required`).
 */
export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = updateTrackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }
  try {
    const result = await updateTrackService(auth.user.id, id, parsed.data);
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    console.error("[tracks/[id]] patch failed", err);
    return NextResponse.json({ ok: false, error: "track_update_failed" }, { status: 500 });
  }
}
