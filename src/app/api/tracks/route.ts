import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  createTrack,
  findTrackByGenerationJobId,
  getGenerationJobById,
  queryTracks,
  stripTrackSecrets,
} from "@/lib/db/queries";
import { parseFeedQuery } from "@/lib/community/feed-query";
import {
  createTrackSchema,
  normalizePublishSeed,
  resolvePublishLyrics,
  withTruthfulSourceTag,
} from "@/lib/tracks/publish-input";
import type { GenerationTimedLyric } from "@/lib/db/schema/generation-jobs";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";
import { DEFAULT_SIGNED_URL_TTL_SEC, getAudioStorage } from "@/lib/music/audio-storage";

/**
 * GET /api/tracks — public community feed (optional auth annotates likes).
 * Supports server-side filtering & sorting over all visible tracks:
 *   ?sort=latest|hot&mode=all|lane|trackless|ring&difficulty=all|low|mid|high
 *   &bpm=all|low|mid|high&q=<keyword>&limit=50
 * Returns `{ ok, tracks, total, limit }` where `total` counts all matches.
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
        const ps = row.audioSource === "ai" ? "ai" : row.audioSource === "imported" ? "imported" : "local_synth";
        const playback = await resolveTrackPlayback({ audioSource: ps, audioStorageKey: row.audioStorageKey }, { storage, ttlSec: DEFAULT_SIGNED_URL_TTL_SEC, signedUrlCache: sharedPlaybackSignedUrlCache });
        return {
          ...stripTrackSecrets(row),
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

/** POST /api/tracks — publish a new track (auth). */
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

  const data = parsed.data;
  // Gate-1 rule: publishing requires an explicit preview confirmation.
  if (data.previewConfirmed !== true) {
    return NextResponse.json({ ok: false, error: "preview_required" }, { status: 400 });
  }
  let audioFields: {
    audioStorageKey: string | null;
    audioSource: "local_synth" | "ai" | "imported";
    audioDurationMs: number;
    audioFormat: string;
    audioSizeBytes: number | null;
    aiProvider: string | null;
    aiModel: string | null;
    generationJobId: string | null;
    hasVocals: boolean;
    lyrics: string | null;
    timedLyrics: GenerationTimedLyric[] | null;
  };
  let prompt = data.prompt ?? null;
  let baseLyricSource: string | null = null;

  if (data.generationJobId) {
    if (data.sourceType !== "generated") {
      return NextResponse.json({ ok: false, error: "invalid_source_type" }, { status: 400 });
    }
    const job = await getGenerationJobById(data.generationJobId);
    if (!job || job.userId !== auth.user.id) {
      return NextResponse.json({ ok: false, error: "generation_not_found" }, { status: 404 });
    }
    if (job.status !== "succeeded" || !job.audioStorageKey) {
      return NextResponse.json({ ok: false, error: "generation_not_ready" }, { status: 409 });
    }
    const duplicate = await findTrackByGenerationJobId(job.id);
    if (duplicate) {
      return NextResponse.json(
        { ok: false, error: "generation_already_published", trackId: duplicate.id },
        { status: 409 }
      );
    }
    prompt = job.prompt;
    baseLyricSource = job.lyricSource ?? (job.customLyrics ? "user" : "ai");
    audioFields = {
      audioStorageKey: job.audioStorageKey,
      audioSource: "ai",
      audioDurationMs: job.actualDurationMs ?? data.audioDurationMs ?? 48_000,
      audioFormat: job.audioFormat ?? "mp3",
      audioSizeBytes: job.audioSizeBytes ?? null,
      aiProvider: job.provider,
      aiModel: job.model,
      generationJobId: job.id,
      hasVocals: !job.makeInstrumental,
      lyrics: job.lyrics ?? null,
      timedLyrics: job.timedLyrics ?? null,
    };
  } else if (data.sourceType === "imported") {
    // Imported audio is never uploaded, persisted or redistributed.
    // Publishing an imported draft stores a deterministic local-synth arrangement
    // at the same BPM (30–60s instrumental), truthfully labeled as local synthesis.
    const arrangementMs = Math.round(Math.min(60, Math.max(30, (data.audioDurationMs || 48_000) / 1000)) * 1000);
    audioFields = {
      audioStorageKey: null,
      audioSource: "local_synth",
      audioDurationMs: arrangementMs,
      audioFormat: "wav",
      audioSizeBytes: null,
      aiProvider: null,
      aiModel: null,
      generationJobId: null,
      hasVocals: false,
      lyrics: null,
      timedLyrics: null,
    };
  } else {
    audioFields = {
      audioStorageKey: null,
      audioSource: "local_synth",
      audioDurationMs: data.audioDurationMs ?? 48_000,
      audioFormat: "mp3",
      audioSizeBytes: null,
      aiProvider: null,
      aiModel: null,
      generationJobId: null,
      hasVocals: false,
      lyrics: null,
      timedLyrics: null,
    };
  }

  const lyricResolution = resolvePublishLyrics({
    hasVocals: audioFields.hasVocals,
    baseLyrics: audioFields.lyrics,
    baseTimedLyrics: audioFields.timedLyrics,
    baseLyricSource,
    overrideLyrics: data.lyrics,
    lyricEdited: data.lyricEdited,
    durationMs: audioFields.audioDurationMs,
  });
  if (!lyricResolution.ok) {
    return NextResponse.json({ ok: false, error: lyricResolution.error }, { status: 400 });
  }

  const rawTags =
    data.sourceType === "imported" && audioFields.audioSource === "local_synth"
      ? Array.from(new Set(["本地改编", ...data.tags.filter((tag) => tag !== "外部导入" && tag !== "导入")])).slice(0, 6)
      : data.tags;

  try {
    const track = await createTrack({
      userId: auth.user.id,
      title: data.title,
      artist: data.artist || auth.user.name || "匿名霓虹",
      bpm: data.bpm,
      difficulty: data.difficulty,
      tags: withTruthfulSourceTag(rawTags, audioFields.audioSource),
      prompt,
      sourceType: data.sourceType,
      coverSeed: normalizePublishSeed(data.coverSeed),
      chartSeed: normalizePublishSeed(data.chartSeed),
      templateId: data.templateId,
      ...audioFields,
      ...lyricResolution.value,
    });
    return NextResponse.json({ ok: true, track: stripTrackSecrets(track) }, { status: 201 });
  } catch (err) {
    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (pgCode === "23505" && data.generationJobId) {
      return NextResponse.json(
        { ok: false, error: "generation_already_published" },
        { status: 409 }
      );
    }
    console.error("[tracks] create failed", err);
    return NextResponse.json({ ok: false, error: "publish_failed" }, { status: 500 });
  }
}
