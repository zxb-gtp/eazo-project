import { templateById } from "@/lib/game/templates";
import type { TrackWithLike } from "@/lib/db/queries/tracks";

/** 排序口径：按时间降序或按点赞降序。 */
export type SortKey = "latest" | "hot";
/** 表现模式筛选，all 表示不筛选。 */
export type ModeFilter = "all" | "lane" | "trackless" | "ring";
/** low/mid/high 为预置区间；all 表示不筛选。 */
export type RangeKey = "all" | "low" | "mid" | "high";

/** 广场筛选条件的完整集合。 */
export interface FeedFilters {
  sort: SortKey;
  mode: ModeFilter;
  difficulty: RangeKey;
  bpm: RangeKey;
  keyword: string;
}

/** 默认视图：最新、全部、空关键词。 */
export const DEFAULT_FILTERS: FeedFilters = {
  sort: "latest",
  mode: "all",
  difficulty: "all",
  bpm: "all",
  keyword: "",
};

/** 是否存在除排序外的生效筛选条件（用于「筛选中」提示与空态区分）。 */
export function hasActiveFeedFilters(filters: FeedFilters): boolean {
  return (
    filters.mode !== "all" ||
    filters.difficulty !== "all" ||
    filters.bpm !== "all" ||
    filters.keyword.trim().length > 0
  );
}

/** 难度闭区间 [min, max]。 */
export const DIFFICULTY_RANGES: Record<RangeKey, readonly [number, number]> = {
  all: [1, 12],
  low: [1, 4],
  mid: [5, 8],
  high: [9, 12],
};

/**
 * Upper sentinel for open-ended BPM ranges. Must stay inside PostgreSQL's
 * 4-byte `integer` range because the same ranges are bound as SQL params
 * against `tracks.bpm` (Number.MAX_SAFE_INTEGER overflows int4).
 */
const BPM_OPEN_MAX = 2_147_483_647;

/** BPM 闭区间 [min, max]。 */
export const BPM_RANGES: Record<RangeKey, readonly [number, number]> = {
  all: [0, BPM_OPEN_MAX],
  low: [0, 99],
  mid: [100, 139],
  high: [140, BPM_OPEN_MAX],
};

/**
 * 兼容 Drizzle(Date) 与 JSON 反序列化(string) 两种 createdAt 形态。
 * 非法/缺失时间统一回退为 0，避免排序时抛错。
 */
export function timeOf(v: Date | string): number {
  const ms = typeof v === "string" ? Date.parse(v) : v.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * 纯函数：先筛选后排序，不修改入参数组。
 * - keyword 仅做大小写不敏感的子串匹配（标题 / 作者 / 标签）；
 * - tags 允许为 null/undefined（历史脏数据）；
 * - 热度并列时按时间降序，保证顺序稳定。
 */
export function filterAndSortTracks(
  tracks: readonly TrackWithLike[],
  filters: FeedFilters
): TrackWithLike[] {
  const kw = filters.keyword.trim().toLocaleLowerCase();
  const [dMin, dMax] = DIFFICULTY_RANGES[filters.difficulty];
  const [bMin, bMax] = BPM_RANGES[filters.bpm];

  const filtered = tracks.filter((t) => {
    if (filters.mode !== "all" && templateById(t.templateId).mode !== filters.mode) return false;
    if (t.difficulty < dMin || t.difficulty > dMax) return false;
    if (t.bpm < bMin || t.bpm > bMax) return false;
    if (kw) {
      const hay = [t.title, t.artist, ...(t.tags ?? [])].join(" ").toLocaleLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    const byTime = timeOf(b.createdAt) - timeOf(a.createdAt);
    if (filters.sort === "hot") {
      const byLikes = b.likesCount - a.likesCount;
      return byLikes !== 0 ? byLikes : byTime;
    }
    return byTime;
  });
}
