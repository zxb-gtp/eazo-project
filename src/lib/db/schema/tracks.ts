import { sql, type InferSelectModel } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { generationJobs, type GenerationTimedLyric } from "./generation-jobs";

export const AUDIO_SOURCES = ["local_synth", "ai", "imported"] as const;

export type AudioSource = (typeof AUDIO_SOURCES)[number];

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
    // PRD v1.2 §6.2 — audio truth lives in private storage; never persist signed URLs.
    audioStorageKey: text("audio_storage_key"),
    audioSource: varchar("audio_source", { length: 16 }).notNull().default("local_synth"),
    audioDurationMs: integer("audio_duration_ms"),
    audioFormat: varchar("audio_format", { length: 8 }).notNull().default("mp3"),
    audioSizeBytes: integer("audio_size_bytes"),
    aiProvider: varchar("ai_provider", { length: 32 }),
    aiModel: varchar("ai_model", { length: 64 }),
    generationJobId: uuid("generation_job_id").references(() => generationJobs.id, {
      onDelete: "set null",
    }),
    hasVocals: boolean("has_vocals").notNull().default(false),
    // V1 timed lyrics (PRD v1.2): copied from the source generation job when publishing AI tracks.
    lyrics: text("lyrics"),
    timedLyrics: jsonb("timed_lyrics").$type<GenerationTimedLyric[]>(),
    // 'user' = 自定义歌词, 'ai' = AI 写词, null = 无人声/非 AI；lyricEdited 记录发布后歌词编辑。
    lyricSource: varchar("lyric_source", { length: 16 }),
    lyricEdited: boolean("lyric_edited").notNull().default(false),
    // Status: 'visible' (public) | 'private' (owner only, never in plaza/MCP) | 'hidden' (moderation takedown; owner cannot restore).
    status: varchar("status", { length: 16 }).notNull().default("visible"),
    hiddenAt: timestamp("hidden_at"),
    hiddenReason: text("hidden_reason"),
    gameEnabled: boolean("game_enabled").notNull().default(true),
    previewedAt: timestamp("previewed_at"),
    genres: text("genres").array().notNull().default([]),
    moods: text("moods").array().notNull().default([]),
    lyricConfirmed: boolean("lyric_confirmed").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    createdAtIdx: index("tracks_created_at_idx").on(table.createdAt),
    userIdIdx: index("tracks_user_id_idx").on(table.userId),
    statusCreatedAtIdx: index("tracks_status_created_at_idx").on(table.status, table.createdAt),
    generationJobIdx: uniqueIndex("tracks_generation_job_id_idx").on(table.generationJobId),
    // Partial indexes matching queryTracks feed projections (report 2027-01-01, I1 + I2).
    visibleCreatedMsIdx: index("tracks_visible_created_ms_id_idx")
      .on(
        sql`date_trunc('milliseconds', ${table.createdAt}) desc`,
        sql`${table.id} desc`
      )
      .where(sql`${table.status} = 'visible'`),
    visibleFeedHotIdx: index("tracks_visible_feed_hot_idx")
      .on(
        sql`${table.likesCount} desc`,
        sql`date_trunc('milliseconds', ${table.createdAt}) desc`,
        sql`${table.id} desc`
      )
      .where(sql`${table.status} = 'visible'`),
  })
);

export type Track = InferSelectModel<typeof tracks>;
