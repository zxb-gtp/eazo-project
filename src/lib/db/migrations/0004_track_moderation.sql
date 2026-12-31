CREATE TABLE "track_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"reporter_id" varchar(128) NOT NULL,
	"reason" varchar(32) NOT NULL,
	"detail" text,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"handled_at" timestamp,
	"handled_by" varchar(128),
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "moderation_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"report_id" uuid,
	"action" varchar(32) NOT NULL,
	"actor_id" varchar(128) NOT NULL,
	"note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "status" varchar(16) DEFAULT 'visible' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "hidden_at" timestamp;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "hidden_reason" text;--> statement-breakpoint
ALTER TABLE "track_reports" ADD CONSTRAINT "track_reports_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_reports" ADD CONSTRAINT "track_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "track_reports_reporter_track_unique" ON "track_reports" USING btree ("reporter_id","track_id");--> statement-breakpoint
CREATE INDEX "track_reports_track_id_idx" ON "track_reports" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "track_reports_status_created_at_idx" ON "track_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "moderation_logs_track_id_idx" ON "moderation_logs" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "moderation_logs_created_at_idx" ON "moderation_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "tracks_status_created_at_idx" ON "tracks" USING btree ("status","created_at");