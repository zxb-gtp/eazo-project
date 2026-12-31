ALTER TABLE "generation_jobs" ADD COLUMN "lyrics" text;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "timed_lyrics" jsonb;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "duration_retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "result_acknowledged_at" timestamp;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "lyrics" text;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "timed_lyrics" jsonb;