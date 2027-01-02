import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { queryTracks, stripTrackSecrets } from "@/lib/db/queries";
import { parseFeedQuery } from "@/lib/community/feed-query";
import { createTrackSchema } from "@/lib/tracks/publish-input";
import { createTrackService } from "@/lib/tracks/track-service";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";

/**
 * GET /api/tracks — public community feed of `visible` tracks only (never private).
 * Supports ?sort, ?mode, ?difficulty, ?bpm, ?genre, ?vocals, ?mood, ?play, ?q, ?limit, ?cursor.
 */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  const viewerId = auth.ok ? auth.user.id : undefined;

  const parsed = parseFeedQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }
  const { limit, cursor, ...filters } = parsed.query;

  try {
    const page = await queryTracks({ viewerId, limit, cursor, ...filters });
    const storage = getAudioStorage();
    const tracks = await Promise.all(
      page.tracks.map(async (row) => {
        const ps =
          row.audioSource === "ai" ? "ai" : row.audioSource === "imported" ? "imported" : "local_synth";
        const playback = await resolveTrackPlayback(
          { audioSource: ps, audioStorageKey: row.audioStorageKey },
          { storage, ttlSec: DEFAULT_SIGNED_URL_TTL_SEC, signedUrlCache: sharedPlaybackSignedUrlCache }
        );
        return {
          ...stripTrackSecrets(row),
          previewed: Boolean(row.previewedAt),
          audioUrl: (row as { audioUrl?: string | null }).audioUrl ?? playback.audioUrl,
        };
      })
    );
    return NextResponse.json({
      ok: true,
      tracks,
      total: page.total,
      limit,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    });
  } catch (err) {
    console.error("[tracks] list failed", err);
    return NextResponse.json({ ok: false, error: "feed_unavailable" }, { status: 500 });
  }
}

/** POST /api/tracks — persist track (private by default; same job idempotent 200). */
export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const parsed = createTrackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await createTrackService(auth.user.id, auth.user.name, parsed.data);
  return NextResponse.json(result.body, { status: result.status });
}
