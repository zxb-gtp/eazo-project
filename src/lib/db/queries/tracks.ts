import { and, count, desc, eq, gte, ilike, inArray, isNotNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { db } from "../client";
import { trackLikes } from "../schema/track-likes";
import { trackReports } from "../schema/track-reports";
import { artistFollows } from "../schema/artist-follows";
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
  compareFeedOrder,
  filterAndSortTracks,
  isAfterFeedCursor,
  type FeedFilters,
} from "@/lib/community/filter-tracks";
import {
  clampFeedLimit,
  decodeFeedCursor,
  encodeFeedCursor,
  escapeLikePattern,
  FEED_MAX_LIMIT,
} from "@/lib/community/feed-query";
import { getTrackGenres, getTrackMoods } from "@/lib/tracks/genre-mood";

export type TrackWithLike = Track & {
  liked: boolean;
  /** True when the authenticated viewer follows this track's author. */
  followingAuthor?: boolean;
  /** True when the authenticated viewer has already reported this track. */
  reported?: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  lyricSource: tracks.lyricSource,
  lyricEdited: tracks.lyricEdited,
  status: tracks.status,
  hiddenAt: tracks.hiddenAt,
  hiddenReason: tracks.hiddenReason,
  gameEnabled: tracks.gameEnabled,
  previewedAt: tracks.previewedAt,
  genres: tracks.genres,
  moods: tracks.moods,
  lyricConfirmed: tracks.lyricConfirmed,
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
  cursor?: string | null;
}

export interface TracksPageResult {
  tracks: TrackWithLike[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

const CHART_MODES: readonly ChartMode[] = ["lane", "trackless", "ring"];

/**
 * SQL counterpart of `filterAndSortTracks`: visibility + mode/difficulty/bpm
 * ranges + literal keyword match on title / artist / tags.
 */
function buildFeedWhere(filters: FeedFilters) {
  const conditions = [eq(tracks.status, "visible")];
  const play = filters.play ?? "all";
  const genre = filters.genre ?? "all";
  const vocals = filters.vocals ?? "all";
  const mood = filters.mood ?? "all";

  if (genre !== "all") {
    conditions.push(sql`${genre} = ANY(${tracks.genres})`);
  }
  if (vocals === "vocal") {
    conditions.push(eq(tracks.hasVocals, true));
  } else if (vocals === "instrumental") {
    conditions.push(eq(tracks.hasVocals, false));
  }
  if (mood !== "all") {
    conditions.push(sql`${mood} = ANY(${tracks.moods})`);
  }
  if (play === "playable") {
    conditions.push(eq(tracks.gameEnabled, true));
  } else if (play === "pure") {
    conditions.push(eq(tracks.gameEnabled, false));
  }

  // Mirrors HTML getFilteredTracks: mode/difficulty are ignored when play === 'pure',
  // and only match playable (gameEnabled !== false) tracks otherwise.
  if (play !== "pure") {
    if (filters.mode !== "all") {
      conditions.push(eq(tracks.gameEnabled, true));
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
      conditions.push(eq(tracks.gameEnabled, true));
      const [min, max] = DIFFICULTY_RANGES[filters.difficulty];
      conditions.push(gte(tracks.difficulty, min), lte(tracks.difficulty, max));
    }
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
        ilike(tracks.prompt, pattern),
        sql`array_to_string(${tracks.tags}, ' ') ILIKE ${pattern}`
      )!
    );
  }

  return and(...conditions);
}

/**
 * Server-side community feed query: filters & sorts in the database over all
 * visible tracks (not just the newest page), then returns one keyset page plus
 * the total number of matching tracks and the next-page cursor.
 *
 * Keyset ordering uses millisecond-truncated timestamps plus `id DESC` tiebreak:
 * - latest: `(created_at_ms DESC, id DESC)`
 * - hot:    `(likes_count DESC, created_at_ms DESC, id DESC)`
 * Page fetch uses `limit + 1` so `hasMore` is exact without offset scans.
 */
export async function queryTracks(
  opts: QueryTracksOptions = {}
): Promise<TracksPageResult> {
  const filters: FeedFilters = {
    sort: opts.sort ?? "latest",
    mode: opts.mode ?? "all",
    difficulty: opts.difficulty ?? "all",
    bpm: opts.bpm ?? "all",
    keyword: opts.keyword ?? "",
    genre: opts.genre ?? "all",
    vocals: opts.vocals ?? "all",
    mood: opts.mood ?? "all",
    play: opts.play ?? "all",
  };
  const limit = clampFeedLimit(opts.limit);
  const cursor = decodeFeedCursor(opts.cursor, filters.sort);

  if (previewMockEnabled()) {
    const matched = filterAndSortTracks(getMockTracks(FEED_MAX_LIMIT), filters).sort((a, b) =>
      compareFeedOrder(filters.sort, a, b)
    );
    const afterCursor = cursor ? matched.filter((t) => isAfterFeedCursor(filters.sort, t, cursor)) : matched;
    const page = afterCursor.slice(0, limit);
    const hasMore = afterCursor.length > limit;
    return {
      tracks: page.map((t) => ({
        ...t,
        followingAuthor: t.followingAuthor ?? false,
        reported: t.reported ?? false,
      })),
      total: matched.length,
      hasMore,
      nextCursor: hasMore && page.length ? encodeFeedCursor(page[page.length - 1], filters.sort) : null,
    };
  }

  const baseWhere = buildFeedWhere(filters);
  const countQuery = db.select({ value: count() }).from(tracks).where(baseWhere);

  const createdAtMs = sql`date_trunc('milliseconds', ${tracks.createdAt})`;
  const orderBy =
    filters.sort === "hot"
      ? [desc(tracks.likesCount), desc(createdAtMs), desc(tracks.id)]
      : [desc(createdAtMs), desc(tracks.id)];

  const cursorWhere = cursor
    ? buildCursorWhere(filters.sort, cursor)
    : undefined;
  const where = cursorWhere ? and(baseWhere, cursorWhere) : baseWhere;

  const rowsQuery = db
    .select(baseSelect)
    .from(tracks)
    .where(where)
    .orderBy(...orderBy)
    .limit(limit + 1);
  const [countRows, rawRows] = await Promise.all([countQuery, rowsQuery]);
  const countRow = countRows[0];

  const hasMore = rawRows.length > limit;
  const pageRows = rawRows.slice(0, limit);
  const nextCursor =
    hasMore && pageRows.length > 0
      ? encodeFeedCursor(pageRows[pageRows.length - 1], filters.sort)
      : null;

  const { likedSet, followingAuthorSet, reportedSet } = await getViewerTrackFlags(
    pageRows,
    opts.viewerId
  );
  return {
    tracks: pageRows.map((r) => ({
      ...r,
      liked: likedSet.has(r.id),
      followingAuthor: followingAuthorSet.has(r.userId),
      reported: reportedSet.has(r.id),
    })) satisfies TrackWithLike[],
    total: Number(countRow?.value ?? 0),
    hasMore,
    nextCursor,
  };
}

/** Formats a JS Date into the stored wall-clock string (Drizzle parses timestamp-without-tz with "+0000"). */
function toLocalWallTimestampLiteral(date: Date): string {
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.` +
    `${pad(date.getUTCMilliseconds(), 3)}`
  );
}

function buildCursorWhere(
  sort: "latest" | "hot",
  cursor: { createdAtMs: number; likesCount: number; id: string }
) {
  const createdAtMs = sql`date_trunc('milliseconds', ${tracks.createdAt})`;
  // created_at is `timestamp without time zone` and Drizzle's PgTimestamp maps it to a JS Date via
  // `new Date(value + "+0000")` (i.e. stored wall clock == UTC fields of the Date). Format cursorMs
  // back to that exact UTC wall clock so `latest` / `hot` keyset comparisons use one time basis in
  // any DB session TimeZone. Inner `CAST(... AS text)` stops postgres.js from re-serializing `$1`
  // as a `timestamptz` parameter (which would shift the wall clock by the session TimeZone).
  const cursorTs = sql`CAST(CAST(${toLocalWallTimestampLiteral(new Date(cursor.createdAtMs))} AS text) AS timestamp)`;
  if (sort === "hot") {
    return or(
      lt(tracks.likesCount, cursor.likesCount),
      and(eq(tracks.likesCount, cursor.likesCount), lt(createdAtMs, cursorTs)),
      and(
        eq(tracks.likesCount, cursor.likesCount),
        eq(createdAtMs, cursorTs),
        lt(tracks.id, cursor.id)
      )
    );
  }
  return or(
    lt(createdAtMs, cursorTs),
    and(eq(createdAtMs, cursorTs), lt(tracks.id, cursor.id))
  );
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
  if (!UUID_RE.test(id)) return undefined;
  const where = opts.includeHidden
    ? eq(tracks.id, id)
    : and(eq(tracks.id, id), eq(tracks.status, "visible"));
  const rows = await db.select().from(tracks).where(where).limit(1);
  return rows[0];
}

/** Returns whether `userId` liked `trackId`; false for anonymous viewers or non-UUID ids. */
export async function isTrackLikedByUser(
  trackId: string,
  userId?: string | null
): Promise<boolean> {
  if (!userId || !UUID_RE.test(trackId) || previewMockEnabled()) return false;
  const rows = await db
    .select({ id: trackLikes.id })
    .from(trackLikes)
    .where(and(eq(trackLikes.userId, userId), eq(trackLikes.trackId, trackId)))
    .limit(1);
  return rows.length > 0;
}

export interface ViewerTrackFlags {
  likedSet: Set<string>;
  followingAuthorSet: Set<string>;
  reportedSet: Set<string>;
}

/**
 * Batch-resolves viewer-specific flags (`liked`, `followingAuthor`, `reported`)
 * for a page of tracks in 3 indexed `IN` queries (zero N+1). Anonymous viewers
 * and preview-mock mode return empty sets.
 */
export async function getViewerTrackFlags(
  rows: ReadonlyArray<{ id: string; userId: string }>,
  viewerId?: string
): Promise<ViewerTrackFlags> {
  const likedSet = new Set<string>();
  const followingAuthorSet = new Set<string>();
  const reportedSet = new Set<string>();
  if (!viewerId || rows.length === 0 || previewMockEnabled()) {
    return { likedSet, followingAuthorSet, reportedSet };
  }
  const trackIds = rows.map((r) => r.id);
  const authorIds = [...new Set(rows.map((r) => r.userId))];
  const [liked, follows, reports] = await Promise.all([
    db
      .select({ trackId: trackLikes.trackId })
      .from(trackLikes)
      .where(and(eq(trackLikes.userId, viewerId), inArray(trackLikes.trackId, trackIds))),
    db
      .select({ followingId: artistFollows.followingId })
      .from(artistFollows)
      .where(
        and(eq(artistFollows.followerId, viewerId), inArray(artistFollows.followingId, authorIds))
      ),
    db
      .select({ trackId: trackReports.trackId })
      .from(trackReports)
      .where(and(eq(trackReports.reporterId, viewerId), inArray(trackReports.trackId, trackIds))),
  ]);
  liked.forEach((l) => likedSet.add(l.trackId));
  follows.forEach((f) => followingAuthorSet.add(f.followingId));
  reports.forEach((r) => reportedSet.add(r.trackId));
  return { likedSet, followingAuthorSet, reportedSet };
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
  lyricSource?: string | null;
  lyricEdited?: boolean;
  status?: string;
  gameEnabled?: boolean;
  lyricConfirmed?: boolean;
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
      lyricSource: data.lyricSource ?? null,
      lyricEdited: data.lyricEdited ?? false,
      status: data.status ?? "private",
      gameEnabled: data.gameEnabled ?? true,
      lyricConfirmed: data.lyricConfirmed ?? false,
      genres: getTrackGenres({ tags: data.tags, prompt: data.prompt ?? null, title: data.title }),
      moods: getTrackMoods({ tags: data.tags, prompt: data.prompt ?? null, title: data.title }),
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

export async function listMyTracks(userId: string): Promise<TrackWithLike[]> {
  const rows = await db
    .select()
    .from(tracks)
    .where(eq(tracks.userId, userId))
    .orderBy(desc(tracks.createdAt))
    .limit(100);
  if (rows.length === 0) return [];
  const likedSet = new Set(
    (
      await db
        .select({ trackId: trackLikes.trackId })
        .from(trackLikes)
        .where(and(eq(trackLikes.userId, userId), inArray(trackLikes.trackId, rows.map((r) => r.id))))
    ).map((r) => r.trackId)
  );
  return rows.map((r) => ({ ...r, liked: likedSet.has(r.id) }));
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

/** Idempotent owner-only preview marker; never clears an earlier preview timestamp. */
export async function recordTrackPreview(
  userId: string,
  trackId: string
): Promise<{ previewedAt: Date } | null> {
  if (!UUID_RE.test(trackId) || !userId) return null;
  const rows = await db
    .update(tracks)
    .set({ previewedAt: sql`COALESCE(${tracks.previewedAt}, now())` })
    .where(and(eq(tracks.id, trackId), eq(tracks.userId, userId), ne(tracks.status, "hidden")))
    .returning({ previewedAt: tracks.previewedAt });
  const ts = rows[0]?.previewedAt;
  return ts ? { previewedAt: ts } : null;
}

/**
 * Atomic owner-only title / visibility update.
 * - Never matches `status = 'hidden'` when changing status (cannot undo moderation takedown).
 * - Setting `visible` requires a persisted `previewed_at` (already-visible tracks stay visible).
 * Returns null when not found, not owned, or guarded by moderation/preview rules.
 */
export async function updateMyTrack(
  userId: string,
  trackId: string,
  patch: { title?: string; status?: "private" | "visible" }
): Promise<Track | null> {
  if (!UUID_RE.test(trackId) || !userId) return null;
  const conds = [eq(tracks.id, trackId), eq(tracks.userId, userId)];
  if (patch.status !== undefined) {
    conds.push(ne(tracks.status, "hidden"));
    if (patch.status === "visible") {
      conds.push(or(isNotNull(tracks.previewedAt), eq(tracks.status, "visible"))!);
    }
  }
  const values: Partial<typeof tracks.$inferInsert> = {};
  if (patch.title !== undefined) values.title = patch.title;
  if (patch.status !== undefined) values.status = patch.status;
  if (Object.keys(values).length === 0) return null;
  const rows = await db
    .update(tracks)
    .set(values)
    .where(and(...conds))
    .returning();
  return rows[0] ?? null;
}

/**
 * Toggles a like for (userId, trackId) and keeps tracks.likesCount in sync.
 * Serialized per (user, track) in one transaction with the track row locked,
 * so concurrent toggles never duplicate `track_likes` rows, double-decrement
 * `likesCount` below 0, or hit unique-constraint 500s. Non-UUID ids and missing
 * or hidden tracks return null.
 */
export async function toggleTrackLike(
  userId: string,
  trackId: string
): Promise<{ liked: boolean; likesCount: number } | null> {
  if (!UUID_RE.test(trackId)) return null;

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`${trackId}:${userId}`}, 0))`
    );
    const lockedTracks = await tx
      .select({ id: tracks.id })
      .from(tracks)
      .where(
        and(
          eq(tracks.id, trackId),
          or(
            eq(tracks.status, "visible"),
            and(eq(tracks.status, "private"), eq(tracks.userId, userId))
          )
        )
      )
      .limit(1)
      .for("update");
    if (!lockedTracks.length) return null;

    const existing = await tx
      .select({ id: trackLikes.id })
      .from(trackLikes)
      .where(and(eq(trackLikes.userId, userId), eq(trackLikes.trackId, trackId)))
      .limit(1);

    if (existing.length) {
      await tx.delete(trackLikes).where(eq(trackLikes.id, existing[0].id));
      const rows = await tx
        .update(tracks)
        .set({ likesCount: sql`greatest(0, ${tracks.likesCount} - 1)` })
        .where(eq(tracks.id, trackId))
        .returning({ likesCount: tracks.likesCount });
      return { liked: false, likesCount: rows[0]?.likesCount ?? 0 };
    }

    await tx.insert(trackLikes).values({ userId, trackId });
    const rows = await tx
      .update(tracks)
      .set({ likesCount: sql`${tracks.likesCount} + 1` })
      .where(eq(tracks.id, trackId))
      .returning({ likesCount: tracks.likesCount });
    return { liked: true, likesCount: rows[0]?.likesCount ?? 1 };
  });
}

export interface MyTrackStats {
  /** All published tracks including hidden ones (matches HTML 我的作品 count). */
  tracks: number;
  likes: number;
  plays: number;
}

/** Unbounded aggregate for the `me-stats` card so totals never truncate at 100 rows. */
export async function getMyTrackStats(userId: string): Promise<MyTrackStats> {
  const [row] = await db
    .select({
      tracks: count(),
      likes: sql<number>`coalesce(sum(${tracks.likesCount}), 0)::int`,
      plays: sql<number>`coalesce(sum(${tracks.playsCount}), 0)::int`,
    })
    .from(tracks)
    .where(eq(tracks.userId, userId));
  return {
    tracks: Number(row?.tracks ?? 0),
    likes: Number(row?.likes ?? 0),
    plays: Number(row?.plays ?? 0),
  };
}

/** Counts a play only for visible tracks; returns false when missing, non-UUID or hidden. */
export async function incrementTrackPlays(trackId: string): Promise<boolean> {
  if (!UUID_RE.test(trackId)) return false;
  if (previewMockEnabled()) return Boolean(getMockTrackById(trackId));
  const rows = await db
    .update(tracks)
    .set({ playsCount: sql`${tracks.playsCount} + 1` })
    .where(and(eq(tracks.id, trackId), eq(tracks.status, "visible")))
    .returning({ id: tracks.id });
  return rows.length > 0;
}
