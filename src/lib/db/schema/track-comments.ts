import type { InferSelectModel } from "drizzle-orm";
import { index, integer, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";
import { tracks } from "./tracks";

/**
 * User comments on visible tracks (player half-screen comment sheet).
 * Display names and avatars are read live from `users` via join; `likes_count`
 * is stored for the static heart badge shown in the prototype.
 */
export const trackComments = pgTable(
  "track_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    userId: varchar("user_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    likesCount: integer("likes_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    trackCreatedIdx: index("track_comments_track_created_idx").on(table.trackId, table.createdAt),
    userCreatedIdx: index("track_comments_user_created_idx").on(table.userId, table.createdAt),
  })
);

export type TrackComment = InferSelectModel<typeof trackComments>;
