import type { InferSelectModel } from "drizzle-orm";
import { index, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Follower -> track author (`users.id`) relationships. Follows target the
 * track's author user id (not mutable artist display text); self-follows are
 * rejected at the query boundary and duplicates by the unique index.
 */
export const artistFollows = pgTable(
  "artist_follows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    followerId: varchar("follower_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    followingId: varchar("following_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    followerFollowingUnique: uniqueIndex("artist_follows_follower_following_unique").on(
      table.followerId,
      table.followingId
    ),
    followingIdx: index("artist_follows_following_idx").on(table.followingId),
  })
);

export type ArtistFollow = InferSelectModel<typeof artistFollows>;
