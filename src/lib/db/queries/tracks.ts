import { and, count, desc, eq, gte, ilike, inArray, lte, notInArray, or, sql } from "drizzle-orm";
import { db } from "../client";
import { trackLikes } from "../schema/track-likes";
import { tracks, type Track } from "../schema/tracks";
import type { GenerationTimedLyric } from "../schema/generation-jobs";
import {
  getMockTrackById,
  getMockTracks,
  previewMockEnabled,
} from "@/lib/preview-mock";
import { FALLBACK_TEMPLATE_MODE, templateIdsForMode } from "@/lib/game/templates";
import type { ChartMode } from "@/lib/game/chart";
import {
  BPM_RANGES,
  DIFFICULTY_RANGES,
  filterAndSortTracks,
  type FeedFilters,
} from "@/lib/community/filter-tracks";
import { clampFeedLimit, escapeLikePattern, FEED_MAX_LIMIT } from "@/lib/community/feed-query";

export type TrackWithLike = Track & { liked: boolean };

const baseSelect = {
  id: tracks.id,
  userId: tracks.userId,
  title: tracks.title,
  artist: tracks.artist,
  bpm: tracks.bpm,
  difficulty: tracks.difficulty,
  tags: tracks.tags,
  prompt: tracks.prompt,
  sourceType: tracks.sourceType,
  coverSeed: tracks.coverSeed,
  chartSeed: tracks.chartSeed,
  templateId: tracks.templateId,
  likesCount: tracks.likesCount,
  playsCount: tracks.playsCount,
  audioStorageKey: tracks.audioStorageKey,
  audioSource: tracks.audioSource,
  audioDurationMs: tracks.audioDurationMs,
  audioFormat: tracks.audioFormat,
  audioSizeBytes: tracks.audioSizeBytes,
  aiProvider: tracks.aiProvider,
  aiModel: tracks.aiModel,
  generationJobId: tracks.generationJobId,
  hasVocals: tracks.hasVocals,
  lyrics: tracks.lyrics,
  timedLyrics: tracks.timedLyrics,
  status: tracks.status,
  hiddenAt: tracks.hiddenAt,
  hiddenReason: tracks.hiddenReason,
  createdAt: tracks.createdAt,
};

/** Public DTO: strips private storage coordinates and internal moderation notes over HTTP. */
export function stripTrackSecrets<
  T extends { audioStorageKey?: unknown; hiddenReason?: unknown },
>(track: T): Omit<T, "audioStorageKey" | "hiddenReason"> {
  const { audioStorageKey, hiddenReason, ...safe } = track;
  void audioStorageKey;
  void hiddenReason;
  return safe;
}

export interface QueryTracksOptions extends Partial<FeedFilters> {
  viewerId?: string;
  limit?: number;
}

const CHART_MODES: readonly ChartMode[] = ["lane", "trackless", "ring"];

/**
 * SQL counterpart of `filterAndSortTracks`: visibility + mode/difficulty/bpm
 * ranges + literal keyword match on title / artist / tags.
 */
function buildFeedWhere(filters: FeedFilters) {
  const conditions = [eq(tracks.status, "visible")];

  if (filters.mode !== "all") {
    const ids = templateIdsForMode(filters.mode);
    if (filters.mode === FALLBACK_TEMPLATE_MODE) {
      // Unknown/missing template ids resolve to the default template (lane).
      const known = CHART_MODES.flatMap((mode) => templateIdsForMode(mode));
      conditions.push(
        or(inArray(tracks.templateId, ids), notInArray(tracks.templateId, known))!
      );
    } else {
      conditions.push(inArray(tracks.templateId, ids));
    }
  }

  if (filters.difficulty !== "all") {
    const [min, max] = DIFFICULTY_RANGES[filters.difficulty];
    conditions.push(gte(tracks.difficulty, min), lte(tracks.difficulty, max));
  }

  if (filters.bpm !== "all") {
    const [min, max] = BPM_RANGES[filters.bpm];
    conditions.push(gte(tracks.bpm, min), lte(tracks.bpm, max));
  }

  const keyword = filters.keyword.trim();
  if (keyword) {
    const pattern = `%${escapeLikePattern(keyword)}%`;
    conditions.push(
      or(
        ilike(tracks.title, pattern),
        ilike(tracks.artist, pattern),
        sql`array_to_string(${tracks.tags}, ' ') ILIKE ${pattern}`
      )!
    );
  }

  return and(...conditions);
}

/**
 * Server-side community feed query: filters & sorts in the database over all
 * visible tracks (not just the newest page), then returns the page plus the
 * total number of matching tracks for the UI counter.
 */
export async function queryTracks(
  opts: QueryTracksOptions = {}
): Promise<{ tracks: TrackWithLike[]; total: number }> {
  const filters: FeedFilters = {
    sort: opts.sort ?? "latest",
    mode: opts.mode ?? "all",
    difficulty: opts.difficulty ?? "all",
    bpm: opts.bpm ?? "all",
    keyword: opts.keyword ?? "",
  };
  const limit = clampFeedLimit(opts.limit);

  if (previewMockEnabled()) {
    const matched = filterAndSortTracks(getMockTracks(FEED_MAX_LIMIT), filters);
    return { tracks: matched.slice(0, limit), total: matched.length };
  }

  const where = buildFeedWhere(filters);
  const [countRow] = await db.select({ value: count() }).from(tracks).where(where);
  const orderBy =
    filters.sort === "hot"
      ? [desc(tracks.likesCount), desc(tracks.createdAt)]
      : [desc(tracks.createdAt), desc(tracks.id)];
  const rows = await db
    .select(baseSelect)
    .from(tracks)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit);

  const likedSet = new Set<string>();
  if (opts.viewerId && rows.length) {
    const liked = await db
      .select({ trackId: trackLikes.trackId })
      .from(trackLikes)
      .where(
        and(eq(trackLikes.userId, opts.viewerId), inArray(trackLikes.trackId, rows.map((r) => r.id)))
      );
    liked.forEach((l) => likedSet.add(l.trackId));
  }
  return {
    tracks: rows.map((r) => ({ ...r, liked: likedSet.has(r.id) })) satisfies TrackWithLike[],
    total: Number(countRow?.value ?? 0),
  };
}

/**
 * Public feed rows (newest first by default). Thin wrapper over `queryTracks`
 * kept for callers that only need the list (MCP list_tracks, internal helpers).
 */
export async function listTracks(opts: QueryTracksOptions = {}): Promise<TrackWithLike[]> {
  return (await queryTracks(opts)).tracks;
}

/**
 * Looks up a track by id. By default only `visible` tracks are returned, so
 * hidden (taken-down) tracks disappear from play pages and MCP reads; pass
 * `includeHidden` for owner/internal paths.
 */
export async function getTrackById(
  id: string,
  opts: { includeHidden?: boolean } = {}
): Promise<Track | undefined> {
  if (previewMockEnabled()) return getMockTrackById(id);
  const where = opts.includeHidden
    ? eq(tracks.id, id)
    : and(eq(tracks.id, id), eq(tracks.status, "visible"));
  const rows = await db.select().from(tracks).where(where).limit(1);
  return rows[0];
}

export async function createTrack(data: {
  userId: string;
  title: string;
  artist: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  prompt?: string | null;
  sourceType: "generated" | "imported";
  coverSeed: number;
  chartSeed: number;
  templateId: string;
  audioStorageKey?: string | null;
  audioSource?: "local_synth" | "ai" | "imported";
  audioDurationMs?: number | null;
  audioFormat?: string;
  audioSizeBytes?: number | null;
  aiProvider?: string | null;
  aiModel?: string | null;
  generationJobId?: string | null;
  hasVocals?: boolean;
  lyrics?: string | null;
  timedLyrics?: GenerationTimedLyric[] | null;
}): Promise<Track> {
  const rows = await db
    .insert(tracks)
    .values({
      userId: data.userId,
      title: data.title,
      artist: data.artist,
      bpm: data.bpm,
      difficulty: data.difficulty,
      tags: data.tags,
      prompt: data.prompt ?? null,
      sourceType: data.sourceType,
      coverSeed: data.coverSeed,
      chartSeed: data.chartSeed,
      templateId: data.templateId,
      audioStorageKey: data.audioStorageKey ?? null,
      audioSource:
        data.audioSource ?? (data.sourceType === "imported" ? "imported" : "local_synth"),
      audioDurationMs: data.audioDurationMs ?? null,
      audioFormat: data.audioFormat ?? "mp3",
      audioSizeBytes: data.audioSizeBytes ?? null,
      aiProvider: data.aiProvider ?? null,
      aiModel: data.aiModel ?? null,
      generationJobId: data.generationJobId ?? null,
      hasVocals: data.hasVocals ?? false,
      lyrics: data.lyrics ?? null,
      timedLyrics: data.timedLyrics ?? null,
    })
    .returning();
  return rows[0];
}

export async function findTrackByGenerationJobId(
  generationJobId: string
): Promise<Track | undefined> {
  const rows = await db
    .select()
    .from(tracks)
    .where(eq(tracks.generationJobId, generationJobId))
    .limit(1);
  return rows[0];
}

export async function listMyTracks(userId: string): Promise<Track[]> {
  return db
    .select()
    .from(tracks)
    .where(eq(tracks.userId, userId))
    .orderBy(desc(tracks.createdAt))
    .limit(100);
}

/**
 * 历史总榜：按 likesCount 降序取 Top N（只读，不查 track_likes，不返回 liked）。
 * limit 被夹在 [1, 10]，避免异常入参导致全表扫描。已下架（hidden）的作品不参与。
 */
export async function listTopLikedTracks(limit = 3): Promise<Track[]> {
  return db
    .select(baseSelect)
    .from(tracks)
    .where(eq(tracks.status, "visible"))
    .orderBy(desc(tracks.likesCount))
    .limit(Math.min(Math.max(limit, 1), 10));
}

/**
 * Toggles a like for (userId, trackId) and keeps tracks.likesCount in sync.
 * Returns null when the track does not exist or has been hidden (下架).
 */
export async function toggleTrackLike(
  userId: string,
  trackId: string
): Promise<{ liked: boolean; likesCount: number } | null> {
  const visible = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(and(eq(tracks.id, trackId), eq(tracks.status, "visible")))
    .limit(1);
  if (!visible.length) return null;

  const existing = await db
    .select({ id: trackLikes.id })
    .from(trackLikes)
    .where(and(eq(trackLikes.userId, userId), eq(trackLikes.trackId, trackId)))
    .limit(1);

  if (existing.length) {
    await db.delete(trackLikes).where(eq(trackLikes.id, existing[0].id));
    const rows = await db
      .update(tracks)
      .set({ likesCount: sql`${tracks.likesCount} - 1` })
      .where(eq(tracks.id, trackId))
      .returning({ likesCount: tracks.likesCount });
    return { liked: false, likesCount: Math.max(0, rows[0]?.likesCount ?? 0) };
  }

  await db.insert(trackLikes).values({ userId, trackId });
  const rows = await db
    .update(tracks)
          .set({ likesCount: sql`${tracks.likesCount} + 1` })
    .where(eq(tracks.id, trackId))
    .returning({ likesCount: tracks.likesCount });
  return { liked: true, likesCount: rows[0]?.likesCount ?? 1 };
}

/** Counts a play only for visible tracks; returns false when missing or hidden. */
export async function incrementTrackPlays(trackId: string): Promise<boolean> {
  if (previewMockEnabled()) return Boolean(getMockTrackById(trackId));
  const rows = await db
    .update(tracks)
    .set({ playsCount: sql`${tracks.playsCount} + 1` })
    .where(and(eq(tracks.id, trackId), eq(tracks.status, "visible")))
    .returning({ id: tracks.id });
  return rows.length > 0;
}
