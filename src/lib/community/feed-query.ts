/**
 * Wire contract for the public community feed query. Pure helpers shared by
 * the `/api/tracks` route (parsing) and the client API layer (serializing) so
 * server-side filtering and the UI can never drift apart.
 */
import type {
  FeedFilters,
  ModeFilter,
  RangeKey,
  SortKey,
} from "./filter-tracks";
import {
  GENRE_FILTER_VALUES,
  MOOD_FILTER_VALUES,
  PLAY_FILTER_VALUES,
  VOCAL_FILTER_VALUES,
  type GenreFilter,
  type MoodFilter,
  type PlayFilter,
  type VocalFilter,
} from "@/lib/tracks/genre-mood";

export const FEED_DEFAULT_LIMIT = 50;
export const FEED_MAX_LIMIT = 100;
export const FEED_KEYWORD_MAX_LENGTH = 100;

export const SORT_KEYS: readonly SortKey[] = ["latest", "hot"];
export const MODE_FILTERS: readonly ModeFilter[] = ["all", "lane", "trackless", "ring"];
export const RANGE_KEYS: readonly RangeKey[] = ["all", "low", "mid", "high"];
export const GENRE_FILTERS: readonly GenreFilter[] = ["all", ...GENRE_FILTER_VALUES];
export const VOCAL_FILTERS: readonly VocalFilter[] = ["all", ...VOCAL_FILTER_VALUES];
export const MOOD_FILTERS: readonly MoodFilter[] = ["all", ...MOOD_FILTER_VALUES];
export const PLAY_FILTERS: readonly PlayFilter[] = ["all", ...PLAY_FILTER_VALUES];

export interface FeedQuery extends FeedFilters {
  limit: number;
  cursor: string | null;
}

export type FeedQueryParseResult =
  | { ok: true; query: FeedQuery }
  | {
      ok: false;
      error:
        | "invalid_sort"
        | "invalid_mode"
        | "invalid_difficulty"
        | "invalid_bpm"
        | "invalid_genre"
        | "invalid_vocals"
        | "invalid_mood"
        | "invalid_play"
        | "keyword_too_long"
        | "invalid_cursor";
    };

export interface FeedCursorPosition {
  sort: SortKey;
  createdAtMs: number;
  likesCount: number;
  id: string;
}

const FEED_CURSOR_MAX_LENGTH = 512;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Encodes a base64url keyset cursor using only ASCII fields so the exact same
 * codec works in both browser and Node runtimes.
 */
export function encodeFeedCursor(
  item: { id: string; createdAt: Date | string; likesCount: number },
  sort: SortKey
): string {
  const ms = typeof item.createdAt === "string" ? Date.parse(item.createdAt) : item.createdAt.getTime();
  const json = JSON.stringify({
    v: 1,
    s: sort,
    t: Number.isFinite(ms) ? ms : 0,
    l: Math.max(0, Math.round(item.likesCount)),
    i: item.id.toLowerCase(),
  });
  return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decodes and validates a cursor; returns null when malformed or sort mismatches. */
export function decodeFeedCursor(
  raw: string | null | undefined,
  expectedSort?: SortKey
): FeedCursorPosition | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text || text.length > FEED_CURSOR_MAX_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) {
    return null;
  }
  try {
    const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const parsed: unknown = JSON.parse(atob(padded));
    if (!parsed || typeof parsed !== "object") return null;
    const p = parsed as Record<string, unknown>;
    if (p.v !== 1 || (p.s !== "latest" && p.s !== "hot")) return null;
    if (expectedSort && p.s !== expectedSort) return null;
    if (typeof p.t !== "number" || !Number.isInteger(p.t) || p.t < 0) return null;
    if (typeof p.l !== "number" || !Number.isInteger(p.l) || p.l < 0) return null;
    if (typeof p.i !== "string" || !UUID_RE.test(p.i)) return null;
    return { sort: p.s, createdAtMs: p.t, likesCount: p.l, id: p.i.toLowerCase() };
  } catch {
    return null;
  }
}

/** Clamps ?limit= into 1..100; missing or non-numeric values fall back to 50. */
export function clampFeedLimit(raw: number | string | null | undefined): number {
  const n = typeof raw === "number" ? raw : raw ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return FEED_DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(n), 1), FEED_MAX_LIMIT);
}

function parseEnum<T extends string>(
  raw: string | null,
  allowed: readonly T[],
  fallback: T
): T | null {
  if (raw === null || raw === "") return fallback;
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : null;
}

/**
 * Parses `/api/tracks` search params. Unknown enum values and keywords longer
 * than 100 chars are rejected (400) instead of being silently ignored, so a
 * broken client never thinks it is seeing filtered results when it is not.
 */
export function parseFeedQuery(params: URLSearchParams): FeedQueryParseResult {
  const sort = parseEnum(params.get("sort"), SORT_KEYS, "latest");
  if (sort === null) return { ok: false, error: "invalid_sort" };
  const mode = parseEnum(params.get("mode"), MODE_FILTERS, "all");
  if (mode === null) return { ok: false, error: "invalid_mode" };
  const difficulty = parseEnum(params.get("difficulty"), RANGE_KEYS, "all");
  if (difficulty === null) return { ok: false, error: "invalid_difficulty" };
  const bpm = parseEnum(params.get("bpm"), RANGE_KEYS, "all");
  if (bpm === null) return { ok: false, error: "invalid_bpm" };
  const genre = parseEnum(params.get("genre"), GENRE_FILTERS, "all");
  if (genre === null) return { ok: false, error: "invalid_genre" };
  const vocals = parseEnum(params.get("vocals"), VOCAL_FILTERS, "all");
  if (vocals === null) return { ok: false, error: "invalid_vocals" };
  const mood = parseEnum(params.get("mood"), MOOD_FILTERS, "all");
  if (mood === null) return { ok: false, error: "invalid_mood" };
  const play = parseEnum(params.get("play"), PLAY_FILTERS, "all");
  if (play === null) return { ok: false, error: "invalid_play" };

  const keyword = (params.get("q") ?? "").trim();
  if (keyword.length > FEED_KEYWORD_MAX_LENGTH) {
    return { ok: false, error: "keyword_too_long" };
  }

  const rawCursor = (params.get("cursor") ?? "").trim();
  if (rawCursor && !decodeFeedCursor(rawCursor, sort)) {
    return { ok: false, error: "invalid_cursor" };
  }

  return {
    ok: true,
    query: {
      sort,
      mode,
      difficulty,
      bpm,
      genre,
      vocals,
      mood,
      play,
      keyword,
      limit: clampFeedLimit(params.get("limit")),
      cursor: rawCursor || null,
    },
  };
}

/**
 * Serializes filters (and optional keyset cursor) into a query string,
 * omitting defaults to keep URLs short. `limit` is written when provided.
 */
export function feedQueryString(
  filters: Partial<FeedFilters> = {},
  limit?: number,
  cursor?: string | null
): string {
  const params = new URLSearchParams();
  if (filters.sort && filters.sort !== "latest") params.set("sort", filters.sort);
  if (filters.mode && filters.mode !== "all") params.set("mode", filters.mode);
  if (filters.difficulty && filters.difficulty !== "all") {
    params.set("difficulty", filters.difficulty);
  }
  if (filters.bpm && filters.bpm !== "all") params.set("bpm", filters.bpm);
  if (filters.genre && filters.genre !== "all") params.set("genre", filters.genre);
  if (filters.vocals && filters.vocals !== "all") params.set("vocals", filters.vocals);
  if (filters.mood && filters.mood !== "all") params.set("mood", filters.mood);
  if (filters.play && filters.play !== "all") params.set("play", filters.play);
  const keyword = filters.keyword?.trim();
  if (keyword) params.set("q", keyword);
  if (limit !== undefined) params.set("limit", String(clampFeedLimit(limit)));
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

/** Escapes LIKE/ILIKE wildcards so the keyword is matched literally. */
export function escapeLikePattern(keyword: string): string {
  return keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
