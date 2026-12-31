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

export const FEED_DEFAULT_LIMIT = 50;
export const FEED_MAX_LIMIT = 100;
export const FEED_KEYWORD_MAX_LENGTH = 100;

export const SORT_KEYS: readonly SortKey[] = ["latest", "hot"];
export const MODE_FILTERS: readonly ModeFilter[] = ["all", "lane", "trackless", "ring"];
export const RANGE_KEYS: readonly RangeKey[] = ["all", "low", "mid", "high"];

export interface FeedQuery extends FeedFilters {
  limit: number;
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
        | "keyword_too_long";
    };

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

  const keyword = (params.get("q") ?? "").trim();
  if (keyword.length > FEED_KEYWORD_MAX_LENGTH) {
    return { ok: false, error: "keyword_too_long" };
  }

  return {
    ok: true,
    query: { sort, mode, difficulty, bpm, keyword, limit: clampFeedLimit(params.get("limit")) },
  };
}

/**
 * Serializes filters into a query string, omitting defaults to keep URLs
 * short. `limit` is written only when provided.
 */
export function feedQueryString(filters: Partial<FeedFilters> = {}, limit?: number): string {
  const params = new URLSearchParams();
  if (filters.sort && filters.sort !== "latest") params.set("sort", filters.sort);
  if (filters.mode && filters.mode !== "all") params.set("mode", filters.mode);
  if (filters.difficulty && filters.difficulty !== "all") {
    params.set("difficulty", filters.difficulty);
  }
  if (filters.bpm && filters.bpm !== "all") params.set("bpm", filters.bpm);
  const keyword = filters.keyword?.trim();
  if (keyword) params.set("q", keyword);
  if (limit !== undefined) params.set("limit", String(clampFeedLimit(limit)));
  return params.toString();
}

/** Escapes LIKE/ILIKE wildcards so the keyword is matched literally. */
export function escapeLikePattern(keyword: string): string {
  return keyword.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
