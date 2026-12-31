CREATE TABLE "provider_circuit_breakers" (
	"provider" varchar(32) PRIMARY KEY NOT NULL,
	"state" varchar(16) DEFAULT 'closed' NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"opened_until" timestamp,
	"probe_expires_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
