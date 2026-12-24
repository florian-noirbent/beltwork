DROP INDEX "mining_operations_completed_at_idx";--> statement-breakpoint
DROP INDEX "mining_operations_due_at_idx";--> statement-breakpoint
DROP INDEX "mining_operations_status_completed_idx";--> statement-breakpoint
DROP INDEX "player_journal_entries_event_type_idx";--> statement-breakpoint
DROP INDEX "scanned_asteroids_player_id_idx";--> statement-breakpoint
DROP INDEX "domain_events_pending_attempt_idx";--> statement-breakpoint
CREATE INDEX "domain_events_pending_attempt_idx" ON "domain_events" USING btree (coalesce("next_attempt_at", "due_at")) WHERE "domain_events"."failed_at" is null;--> statement-breakpoint
ALTER TABLE "asteroid" DROP COLUMN "seed";--> statement-breakpoint
ALTER TABLE "asteroid" DROP COLUMN "spawned_at";--> statement-breakpoint
ALTER TABLE "domain_events" DROP COLUMN "processed_at";--> statement-breakpoint
ALTER TABLE "mining_operations" DROP COLUMN "due_at";--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN "last_seen_at";