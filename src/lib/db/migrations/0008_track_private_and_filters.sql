ALTER TABLE "tracks" ADD COLUMN "game_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "previewed_at" timestamp;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "genres" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "moods" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "tracks" ADD COLUMN "lyric_confirmed" boolean DEFAULT false NOT NULL;