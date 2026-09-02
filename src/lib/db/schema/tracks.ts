import type { InferSelectModel } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./users";

export const tracks = pgTable(
  "tracks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: varchar("user_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    artist: text("artist").notNull(),
    bpm: integer("bpm").notNull().default(120),
    difficulty: integer("difficulty").notNull().default(1),
    tags: text("tags").array().notNull().default([]),
    prompt: text("prompt"),
    sourceType: varchar("source_type", { length: 16 }).notNull().default("generated"),
    coverSeed: integer("cover_seed").notNull().default(1),
    chartSeed: integer("chart_seed").notNull().default(1),
    templateId: varchar("template_id", { length: 32 }).notNull().default("lane4-dot"),
    likesCount: integer("likes_count").notNull().default(0),
    playsCount: integer("plays_count").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    createdAtIdx: index("tracks_created_at_idx").on(table.createdAt),
    userIdIdx: index("tracks_user_id_idx").on(table.userId),
  })
);

export type Track = InferSelectModel<typeof tracks>;
