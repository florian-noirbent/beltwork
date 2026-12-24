CREATE INDEX "asteroid_depleted_updated_idx" ON "asteroid" USING btree ("updated_at") WHERE "asteroid"."is_depleted";--> statement-breakpoint
CREATE INDEX "mining_operations_asteroid_idx" ON "mining_operations" USING btree ("asteroid_id");--> statement-breakpoint
CREATE INDEX "player_journal_entries_player_type_occurred_idx" ON "player_journal_entries" USING btree ("player_id","event_type","occurred_at");--> statement-breakpoint
CREATE INDEX "player_journal_entries_occurred_idx" ON "player_journal_entries" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "sessions_revoked_idx" ON "sessions" USING btree ("revoked_at") WHERE "sessions"."revoked_at" is not null;