CREATE TYPE "public"."domain_event_scope_type" AS ENUM('station', 'world');--> statement-breakpoint
DROP INDEX "domain_events_due_processed_idx";--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "scope_type" "domain_event_scope_type";--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "scope_id" uuid;--> statement-breakpoint

-- Existing rows: an event with a station is station-scoped, an event without one is world-scoped.
UPDATE "domain_events"
SET
  "scope_type" = CASE WHEN "station_id" IS NULL THEN 'world' ELSE 'station' END::"domain_event_scope_type",
  "scope_id" = "station_id";--> statement-breakpoint
ALTER TABLE "domain_events" ALTER COLUMN "scope_type" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domain_events" ADD COLUMN "failed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "domain_events_pending_attempt_idx" ON "domain_events" USING btree (coalesce("next_attempt_at", "due_at")) WHERE "domain_events"."processed_at" is null and "domain_events"."failed_at" is null;--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_scope_chk" CHECK (("domain_events"."scope_type" = 'station' and "domain_events"."station_id" is not null and "domain_events"."scope_id" = "domain_events"."station_id") or ("domain_events"."scope_type" = 'world' and "domain_events"."station_id" is null and "domain_events"."scope_id" is null));--> statement-breakpoint
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_attempts_non_negative_chk" CHECK ("domain_events"."attempts" >= 0);