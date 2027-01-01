import { sql, type InferSelectModel } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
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

export const GENERATION_JOB_STATUSES = [
  "queued",
  "generating",
  "succeeded",
  "failed",
  "canceled",
  "uncertain",
] as const;

export type GenerationJobStatus = (typeof GENERATION_JOB_STATUSES)[number];

/** One timed lyric line as persisted in `generation_jobs.timed_lyrics` / `tracks.timed_lyrics`. */
export type GenerationTimedLyric = {
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
  estimated?: boolean;
};

/**
 * One external AI-music generation attempt (PRD v1.2 §6.1).
 * Provider URLs are never persisted: audio is downloaded, validated and
 * uploaded to private object storage before `audio_storage_key` is written.
 */
export const generationJobs = pgTable(
  "generation_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: varchar("user_id", { length: 128 })
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Client-generated idempotency key; unique per user. */
    clientRequestId: varchar("client_request_id", { length: 128 }),
    status: varchar("status", { length: 16 }).notNull().default("queued"),
    provider: varchar("provider", { length: 32 }).notNull().default("happyshrimp"),
    model: varchar("model", { length: 64 }).notNull().default("happyshrimp-2.0"),
    providerRegion: varchar("provider_region", { length: 32 }).notNull().default("cn-beijing"),
    providerTaskId: varchar("provider_task_id", { length: 128 }),
    providerStatus: varchar("provider_status", { length: 16 }),
    prompt: text("prompt").notNull(),
    makeInstrumental: boolean("make_instrumental").notNull().default(true),
    aigcWatermarkEnabled: boolean("aigc_watermark_enabled").notNull().default(true),
    requestedDurationMinMs: integer("requested_duration_min_ms").notNull().default(45_000),
    requestedDurationMaxMs: integer("requested_duration_max_ms").notNull().default(60_000),
    actualDurationMs: integer("actual_duration_ms"),
    attemptCount: integer("attempt_count").notNull().default(1),
    audioStorageKey: text("audio_storage_key"),
    audioFormat: varchar("audio_format", { length: 8 }),
    audioSizeBytes: integer("audio_size_bytes"),
    /** Provider-returned lyrics (text) and timed lyric lines, sanitized before persisting. */
    lyrics: text("lyrics"),
    timedLyrics: jsonb("timed_lyrics").$type<GenerationTimedLyric[]>(),
    /** Canonical user-supplied lyric lines (newline-separated) when lyricMode=user. */
    customLyrics: text("custom_lyrics"),
    /** 'user' = user lyrics, 'ai' = AI lyrics (vocal), null = instrumental. */
    lyricSource: varchar("lyric_source", { length: 16 }),
    /** Automatic provider retries spent because the returned audio failed duration validation (max 1). */
    durationRetryCount: integer("duration_retry_count").notNull().default(0),
    errorCode: varchar("error_code", { length: 64 }),
    errorMessage: text("error_message"),
    costEstimate: doublePrecision("cost_estimate"),
    lastPolledAt: timestamp("last_polled_at"),
    consecutivePollFailures: integer("consecutive_poll_failures").notNull().default(0),
    /** When the owner acknowledged the finished result in-app (pending reminder). */
    resultAcknowledgedAt: timestamp("result_acknowledged_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    completedAt: timestamp("completed_at"),
  },
  (table) => ({
    userIdCreatedIdx: index("generation_jobs_user_id_created_at_idx").on(
      table.userId,
      table.createdAt
    ),
    userRequestIdx: uniqueIndex("generation_jobs_user_client_request_idx").on(
      table.userId,
      table.clientRequestId
    ),
    providerTaskIdx: index("generation_jobs_provider_task_idx").on(table.providerTaskId),
    // Partial index for active-job drain/sweep filters status IN ('queued','generating') (report I4).
    activeCreatedIdx: index("generation_jobs_active_created_idx")
      .on(table.createdAt)
      .where(sql`${table.status} in ('queued', 'generating')`),
  })
);

export type GenerationJob = InferSelectModel<typeof generationJobs>;
