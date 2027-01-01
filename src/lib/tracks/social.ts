/**
 * Pure, client-safe types and formatting helpers shared by track comments and
 * artist follow APIs (no DB or Node-only imports — safe for `src/lib/api/*`).
 */

export const COMMENT_MAX_LENGTH = 200;
export const COMMENT_RATE_LIMIT_PER_MINUTE = 20;
export const COMMENT_RATE_LIMIT_WINDOW_MS = 60_000;
export const COMMENT_DEFAULT_LIMIT = 50;
export const COMMENT_MAX_LIMIT = 100;

export type CommentValidationResult =
  | { ok: true; text: string }
  | { ok: false; error: "invalid_comment" | "comment_too_long" };

/**
 * Normalizes comment text for the single-line `<input maxlength=200>` comment
 * composer in the reference prototype: strips NULs, collapses line breaks into
 * spaces, trims surrounding whitespace, and validates 1..200 characters.
 */
export function normalizeCommentContent(raw: unknown): CommentValidationResult {
  if (typeof raw !== "string") return { ok: false, error: "invalid_comment" };
  const cleaned = raw
    .replace(/\u0000/g, "")
    .replace(/\s*[\r\n]+\s*/g, " ")
    .trim();
  if (!cleaned) return { ok: false, error: "invalid_comment" };
  if (cleaned.length > COMMENT_MAX_LENGTH) return { ok: false, error: "comment_too_long" };
  return { ok: true, text: cleaned };
}

export function fallbackCommentAuthorName(locale: string): string {
  return locale.toLowerCase().startsWith("zh") ? "乐迷" : "Listener";
}

/**
 * Relative time label matching HTML comment strings (`刚刚` / `2 分钟前` /
 * `1 小时前` / `3 天前` / `M月D日`), localized for `en-US`.
 */
export function formatCommentTime(createdAt: Date, nowMs: number, locale: string): string {
  const isZh = locale.toLowerCase().startsWith("zh");
  const diffMs = Math.max(0, nowMs - createdAt.getTime());
  if (diffMs < 60_000) return isZh ? "刚刚" : "Just now";
  if (diffMs < 3_600_000) {
    const minutes = Math.max(1, Math.floor(diffMs / 60_000));
    return isZh ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  if (diffMs < 86_400_000) {
    const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
    return isZh ? `${hours} 小时前` : `${hours}h ago`;
  }
  if (diffMs < 7 * 86_400_000) {
    const days = Math.max(1, Math.floor(diffMs / 86_400_000));
    return isZh ? `${days} 天前` : `${days}d ago`;
  }
  const month = createdAt.getMonth() + 1;
  const day = createdAt.getDate();
  return isZh ? `${month}月${day}日` : `${month}/${day}`;
}

/** JSON-serializable comment DTO returned by list & create endpoints. */
export interface TrackCommentItem {
  id: string;
  trackId: string;
  userId: string;
  /** Author display name (HTML `c.user`). */
  user: string;
  avatarUrl: string | null;
  /** Comment body (HTML `c.text`). */
  text: string;
  /** Like count (HTML `c.likes`). */
  likes: number;
  /** True when the viewer authored this comment (HTML `c.mine`). */
  mine: boolean;
  createdAt: string;
  /** Relative display label (HTML `c.time`). */
  time: string;
}

export interface TrackCommentListPage {
  items: TrackCommentItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface FollowAuthorResult {
  followed: boolean;
  authorId: string;
  trackArtist: string;
  changed: boolean;
}
