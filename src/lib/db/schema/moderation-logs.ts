import type { InferSelectModel } from "drizzle-orm";
import { index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

/**
 * Append-only takedown / restore audit trail (处置记录). Intentionally has no
 * foreign key on trackId so the record survives track cleanup — retention is
 * at least 60 days per the V1 compliance baseline.
 */
export const moderationLogs = pgTable(
  "moderation_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    trackId: uuid("track_id").notNull(),
    reportId: uuid("report_id"),
    action: varchar("action", { length: 32 }).notNull(),
    actorId: varchar("actor_id", { length: 128 }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    trackIdIdx: index("moderation_logs_track_id_idx").on(table.trackId),
    createdAtIdx: index("moderation_logs_created_at_idx").on(table.createdAt),
  })
);

export type ModerationLog = InferSelectModel<typeof moderationLogs>;
