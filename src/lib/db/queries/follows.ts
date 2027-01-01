import { and, eq, sql } from "drizzle-orm";
import { db } from "../client";
import { artistFollows } from "../schema/artist-follows";
import { tracks } from "../schema/tracks";
import { ensureLocalUser } from "./users";
import type { FollowAuthorResult } from "@/lib/tracks/social";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class FollowError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, httpStatus: number, message: string) {
    super(message);
    this.name = "FollowError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/**
 * Follows, unfollows, or atomically toggles the author of a visible track for
 * `viewerId`. Follows target the author's `users.id` (stable across artist
 * renames); self-follow is rejected (`cannot_follow_self`) matching HTML's
 * disabled `我的作品` button; hidden or non-UUID tracks return `track_not_found`.
 */
export async function setTrackAuthorFollow(input: {
  trackId: string;
  viewerId: string;
  follow?: boolean;
}): Promise<FollowAuthorResult> {
  if (!UUID_RE.test(input.trackId)) {
    throw new FollowError("track_not_found", 404, "Track not found");
  }

  return db.transaction(async (tx) => {
    // Serialize concurrent toggle taps on the same (viewer, track) pair so a
    // double-click always computes each toggle from the committed prior state.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`track-follow:${input.viewerId}:${input.trackId}`}, 0))`
    );

    const [track] = await tx
      .select({ id: tracks.id, userId: tracks.userId, artist: tracks.artist, status: tracks.status })
      .from(tracks)
      .where(eq(tracks.id, input.trackId))
      .limit(1);
    if (!track || track.status !== "visible") {
      throw new FollowError("track_not_found", 404, "Track not found");
    }
    if (track.userId === input.viewerId) {
      throw new FollowError("cannot_follow_self", 400, "Cannot follow your own track");
    }

    await ensureLocalUser(input.viewerId, tx);

    const [existing] = await tx
      .select({ id: artistFollows.id })
      .from(artistFollows)
      .where(
        and(
          eq(artistFollows.followerId, input.viewerId),
          eq(artistFollows.followingId, track.userId)
        )
      )
      .limit(1);
    const currentlyFollowing = Boolean(existing);
    const target = input.follow ?? !currentlyFollowing;

    if (target && !currentlyFollowing) {
      await tx
        .insert(artistFollows)
        .values({ followerId: input.viewerId, followingId: track.userId })
        .onConflictDoNothing({
          target: [artistFollows.followerId, artistFollows.followingId],
        });
    } else if (!target && currentlyFollowing) {
      await tx
        .delete(artistFollows)
        .where(
          and(
            eq(artistFollows.followerId, input.viewerId),
            eq(artistFollows.followingId, track.userId)
          )
        );
    }

    return {
      followed: target,
      authorId: track.userId,
      trackArtist: track.artist,
      changed: target !== currentlyFollowing,
    };
  });
}

/** Returns the `users.id` list of authors followed by `viewerId`. */
export async function listFollowedAuthorIds(viewerId: string): Promise<string[]> {
  if (!viewerId) return [];
  const rows = await db
    .select({ followingId: artistFollows.followingId })
    .from(artistFollows)
    .where(eq(artistFollows.followerId, viewerId));
  return rows.map((row) => row.followingId);
}
