import type { InferSelectModel } from "drizzle-orm";
import { index, pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";
import { tracks } from "./tracks";

export const trackLikes = pgTable(
  "track_likes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: varchar("user_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    uniqueUserTrack: unique("track_likes_user_track_unique").on(table.userId, table.trackId),
    trackIdIdx: index("track_likes_track_id_idx").on(table.trackId),
  })
);

export type TrackLike = InferSelectModel<typeof trackLikes>;
