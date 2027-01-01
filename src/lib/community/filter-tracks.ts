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

/** BPM 闭区间 [min, max]，与参考原型 bpmBucket 一致：≤105 / 106–125 / ≥126。 */
export const BPM_RANGES: Record<RangeKey, readonly [number, number]> = {
  all: [0, BPM_OPEN_MAX],
  low: [0, 105],
  mid: [106, 125],
  high: [126, BPM_OPEN_MAX],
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

  return filtered.sort((a, b) => compareFeedOrder(filters.sort, a, b));
}

/**
 * 与 SQL `ORDER BY` 一致的稳定排序比较器（降序；返回负数表示 a 排在 b 前面）：
 * - latest：createdAt 降序 → id 降序；
 * - hot：likesCount 降序 → createdAt 降序 → id 降序。
 * 游标分页依赖唯一的 tie-breaker，避免同时间/同点赞作品跨页重复或漏项。
 */
export function compareFeedOrder(
  sort: SortKey,
  a: { id: string; createdAt: Date | string; likesCount: number },
  b: { id: string; createdAt: Date | string; likesCount: number }
): number {
  const byTime = timeOf(b.createdAt) - timeOf(a.createdAt);
  if (sort === "hot") {
    const byLikes = b.likesCount - a.likesCount;
    if (byLikes !== 0) return byLikes;
    if (byTime !== 0) return byTime;
    return compareIdDesc(a.id, b.id);
  }
  if (byTime !== 0) return byTime;
  return compareIdDesc(a.id, b.id);
}

/** True if `item` sorts strictly after the given cursor position for `sort`. */
export function isAfterFeedCursor(
  sort: SortKey,
  item: { id: string; createdAt: Date | string; likesCount: number },
  cursor: { createdAtMs: number; likesCount: number; id: string }
): boolean {
  if (sort === "hot" && item.likesCount !== cursor.likesCount) {
    return item.likesCount < cursor.likesCount;
  }
  const ms = timeOf(item.createdAt);
  if (ms !== cursor.createdAtMs) return ms < cursor.createdAtMs;
  return compareIdDesc(item.id, cursor.id) > 0;
}

function compareIdDesc(aId: string, bId: string): number {
  const a = aId.toLowerCase();
  const b = bId.toLowerCase();
  if (a < b) return 1;
  if (a > b) return -1;
  return 0;
}
