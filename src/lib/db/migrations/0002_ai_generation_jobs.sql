CREATE TABLE "generation_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar(128) NOT NULL,
	"client_request_id" varchar(128),
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"provider" varchar(32) DEFAULT 'happyshrimp' NOT NULL,
	"model" varchar(64) DEFAULT 'happyshrimp-2.0' NOT NULL,
	"provider_region" varchar(32) DEFAULT 'cn-beijing' NOT NULL,
	"provider_task_id" varchar(128),
	"provider_status" varchar(16),
	"prompt" text NOT NULL,
	"make_instrumental" boolean DEFAULT true NOT NULL,
	"aigc_watermark_enabled" boolean DEFAULT true NOT NULL,
	"requested_duration_min_ms" integer DEFAULT 45000 NOT NULL,
	"requested_duration_max_ms" integer DEFAULT 60000 NOT NULL,
	"actual_duration_ms" integer,
	"attempt_count" integer DEFAULT 1 NOT NULL,
	"audio_storage_key" text,
	"audio_format" varchar(8),
	"audio_size_bytes" integer,
	"error_code" varchar(64),
	"error_message" text,
	"cost_estimate" double precision,
	"last_polled_at" timestamp,
	"consecutive_poll_failures" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "audio_storage_key" text;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "audio_source" varchar(16) DEFAULT 'local_synth' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "audio_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "audio_format" varchar(8) DEFAULT 'mp3' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "audio_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "ai_provider" varchar(32);--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "ai_model" varchar(64);--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "generation_job_id" uuid;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "has_vocals" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD CONSTRAINT "generation_jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generation_jobs_user_id_created_at_idx" ON "generation_jobs" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "generation_jobs_user_client_request_idx" ON "generation_jobs" USING btree ("user_id","client_request_id");--> statement-breakpoint
CREATE INDEX "generation_jobs_provider_task_idx" ON "generation_jobs" USING btree ("provider_task_id");--> statement-breakpoint
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_generation_job_id_generation_jobs_id_fk" FOREIGN KEY ("generation_job_id") REFERENCES "public"."generation_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tracks_generation_job_id_idx" ON "tracks" USING btree ("generation_job_id");