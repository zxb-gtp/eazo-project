import { and, count, desc, eq, sql } from "drizzle-orm";
import { db } from "../client";
import { trackComments } from "../schema/track-comments";
import { tracks } from "../schema/tracks";
import { users } from "../schema/users";
import { ensureLocalUser } from "./users";
import {
  canReadTrackComments,
  createCommentPermission,
} from "@/lib/tracks/visibility-policy";
import {
  COMMENT_DEFAULT_LIMIT,
  COMMENT_MAX_LIMIT,
  COMMENT_RATE_LIMIT_PER_MINUTE,
  COMMENT_RATE_LIMIT_WINDOW_MS,
  fallbackCommentAuthorName,
  formatCommentTime,
  normalizeCommentContent,
  type TrackCommentItem,
  type TrackCommentListPage,
} from "@/lib/tracks/social";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TrackCommentError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, httpStatus: number, message: string) {
    super(message);
    this.name = "TrackCommentError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

type CommentJoinRow = {
  id: string;
  trackId: string;
  userId: string;
  content: string;
  likesCount: number;
  createdAt: Date;
  ageSec: number;
  userName: string | null;
  avatarUrl: string | null;
};

function toCommentItem(
  row: CommentJoinRow,
  viewerId: string | undefined,
  locale: string
): TrackCommentItem {
  const trimmedName = row.userName?.trim();
  const ageMs = Math.max(0, Number(row.ageSec) * 1000);
  return {
    id: row.id,
    trackId: row.trackId,
    userId: row.userId,
    user: trimmedName || fallbackCommentAuthorName(locale),
    avatarUrl: row.avatarUrl ?? null,
    text: row.content,
    likes: row.likesCount,
    mine: Boolean(viewerId && row.userId === viewerId),
    createdAt: row.createdAt.toISOString(),
    // Anchor `now` to `createdAt` shifted by SQL-computed age so relative labels
    // never depend on app-server vs PG timezone serialization.
    time: formatCommentTime(row.createdAt, row.createdAt.getTime() + ageMs, locale),
  };
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

export interface ListTrackCommentsOptions {
  viewerId?: string;
  limit?: number;
  offset?: number;
  locale?: string;
}

/**
 * Lists comments on a track newest-first. `visible` tracks are public; `private`
 * tracks return their existing comments (or an empty page) to their owner only,
 * returning `null` for non-owners so HTTP maps to 404 without leaking existence.
 * `hidden` (moderation) tracks always return `null`.
 */
export async function listTrackComments(
  trackId: string,
  opts: ListTrackCommentsOptions = {}
): Promise<TrackCommentListPage | null> {
  if (!UUID_RE.test(trackId)) return null;

  const [trackRow] = await db
    .select({ id: tracks.id, status: tracks.status, userId: tracks.userId })
    .from(tracks)
    .where(eq(tracks.id, trackId))
    .limit(1);
  if (!trackRow || !canReadTrackComments(trackRow, opts.viewerId)) return null;

  const limit = clampInt(opts.limit, COMMENT_DEFAULT_LIMIT, 1, COMMENT_MAX_LIMIT);
  const offset = clampInt(opts.offset, 0, 0, 1_000_000);
  const locale = opts.locale ?? "zh-CN";
  const viewerId = opts.viewerId;

  const [countRow, rows] = await Promise.all([
    db
      .select({ value: count() })
      .from(trackComments)
      .where(eq(trackComments.trackId, trackId)),
    db
      .select({
        id: trackComments.id,
        trackId: trackComments.trackId,
        userId: trackComments.userId,
        content: trackComments.content,
        likesCount: trackComments.likesCount,
        createdAt: trackComments.createdAt,
        ageSec: sql<number>`(extract(epoch from (now()::timestamp - ${trackComments.createdAt})))::float8`,
        userName: users.name,
        avatarUrl: users.avatarUrl,
      })
      .from(trackComments)
      .leftJoin(users, eq(trackComments.userId, users.id))
      .where(eq(trackComments.trackId, trackId))
      .orderBy(desc(trackComments.createdAt), desc(trackComments.id))
      .limit(limit)
      .offset(offset),
  ]);

  const total = Number(countRow[0]?.value ?? 0);
  return {
    items: rows.map((row) => toCommentItem(row, viewerId, locale)),
    total,
    limit,
    offset,
    hasMore: offset + rows.length < total,
  };
}

/**
 * Creates a comment on a `visible` track atomically:
 * - per-user advisory lock + row lock on `tracks` serialize concurrent spam and
 *   moderate-hides: a hidden track can never gain new comments;
 * - `ensureLocalUser` satisfies the `users` FK without clobbering profile data;
 * - rolling 60s window rate limit (`COMMENT_RATE_LIMIT_PER_MINUTE`) throws inside
 *   the transaction so rate-limited attempts insert zero rows.
 */
export async function createTrackComment(input: {
  trackId: string;
  userId: string;
  content: unknown;
  locale?: string;
}): Promise<TrackCommentItem> {
  if (!UUID_RE.test(input.trackId)) {
    throw new TrackCommentError("track_not_found", 404, "Track not found");
  }
  const check = normalizeCommentContent(input.content);
  if (!check.ok) {
    throw new TrackCommentError(
      check.error,
      400,
      check.error === "comment_too_long" ? "Comment must be at most 200 characters" : "Comment cannot be empty"
    );
  }

  const locale = input.locale ?? "zh-CN";
  const windowSec = Math.ceil(COMMENT_RATE_LIMIT_WINDOW_MS / 1000);

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`track-comment:${input.userId}`}, 0))`
    );

    const [trackRow] = await tx
      .select({ id: tracks.id, status: tracks.status, userId: tracks.userId })
      .from(tracks)
      .where(eq(tracks.id, input.trackId))
      .for("update")
      .limit(1);
    if (!trackRow) {
      throw new TrackCommentError("track_not_found", 404, "Track not found");
    }
    const perm = createCommentPermission(trackRow, input.userId);
    if (!perm.ok) {
      throw new TrackCommentError(
        perm.code,
        perm.httpStatus,
        perm.code === "track_private"
          ? "Private tracks do not accept public comments until made public"
          : "Track not found"
      );
    }

    await ensureLocalUser(input.userId, tx);

    const [rateRow] = await tx
      .select({ value: count() })
      .from(trackComments)
      .where(
        and(
          eq(trackComments.userId, input.userId),
          sql`${trackComments.createdAt} >= now() - make_interval(secs => ${windowSec}::float8)`
        )
      );
    if (Number(rateRow?.value ?? 0) >= COMMENT_RATE_LIMIT_PER_MINUTE) {
      throw new TrackCommentError(
        "comment_rate_limited",
        429,
        "Too many comments in a short time, please try again later"
      );
    }

    // Let `defaultNow()` stamp `created_at` on PG's clock, matching `track_likes`
    // and `tracks` and avoiding Drizzle ISO-to-`timestamp` timezone stripping.
    const [inserted] = await tx
      .insert(trackComments)
      .values({
        trackId: input.trackId,
        userId: input.userId,
        content: check.text,
      })
      .returning();
    const [author] = await tx
      .select({ name: users.name, avatarUrl: users.avatarUrl })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    return toCommentItem(
      { ...inserted, ageSec: 0, userName: author?.name ?? null, avatarUrl: author?.avatarUrl ?? null },
      input.userId,
      locale
    );
  });
}
