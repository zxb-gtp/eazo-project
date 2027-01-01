CREATE TABLE "artist_follows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"follower_id" varchar(128) NOT NULL,
	"following_id" varchar(128) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"user_id" varchar(128) NOT NULL,
	"content" text NOT NULL,
	"likes_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "custom_lyrics" text;--> statement-breakpoint
ALTER TABLE "generation_jobs" ADD COLUMN "lyric_source" varchar(16);--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "lyric_source" varchar(16);--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "lyric_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_follows" ADD CONSTRAINT "artist_follows_follower_id_users_id_fk" FOREIGN KEY ("follower_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_follows" ADD CONSTRAINT "artist_follows_following_id_users_id_fk" FOREIGN KEY ("following_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_comments" ADD CONSTRAINT "track_comments_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_comments" ADD CONSTRAINT "track_comments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artist_follows_follower_following_unique" ON "artist_follows" USING btree ("follower_id","following_id");--> statement-breakpoint
CREATE INDEX "artist_follows_following_idx" ON "artist_follows" USING btree ("following_id");--> statement-breakpoint
CREATE INDEX "track_comments_track_created_idx" ON "track_comments" USING btree ("track_id","created_at");--> statement-breakpoint
CREATE INDEX "track_comments_user_created_idx" ON "track_comments" USING btree ("user_id","created_at");