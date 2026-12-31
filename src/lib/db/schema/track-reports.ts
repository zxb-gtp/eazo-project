import type { InferSelectModel } from "drizzle-orm";
import { index, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";
import { users } from "./users";
import { tracks } from "./tracks";

/**
 * User-submitted content reports (V1 compliance baseline). One report per
 * (reporter, track); the unique index keeps duplicate taps idempotent.
 */
export const trackReports = pgTable(
  "track_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id")
      .notNull()
      .references(() => tracks.id, { onDelete: "cascade" }),
    reporterId: varchar("reporter_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reason: varchar("reason", { length: 32 }).notNull(),
    detail: text("detail"),
    status: varchar("status", { length: 16 }).notNull().default("open"),
    handledAt: timestamp("handled_at"),
    handledBy: varchar("handled_by", { length: 128 }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    reporterTrackUnique: uniqueIndex("track_reports_reporter_track_unique").on(
      table.reporterId,
      table.trackId
    ),
    trackIdIdx: index("track_reports_track_id_idx").on(table.trackId),
    statusCreatedAtIdx: index("track_reports_status_created_at_idx").on(
      table.status,
      table.createdAt
    ),
  })
);

export type TrackReport = InferSelectModel<typeof trackReports>;
