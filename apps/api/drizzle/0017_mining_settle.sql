-- Roadmap item P5-09: mining joins the station simulation, which applies the phase ends of an
-- operation at any later settle. The reason a rig flies home by itself was carried by the payload
-- of its return event; it moves to the operation, so that it outlives the event.
--
-- Existing rows (roadmap section 3.8): each rig flying home whose return event is still queued
-- takes the reason of that event. A rig flying home after a recall has none, as before. The queued
-- events of the three mining types stay in the table: their handler now only settles the station
-- at their due time and deletes them.
--
-- The partial index on the asteroid of the active operations serves the map, which keeps showing
-- a depleted asteroid while an operation on it is still active.
ALTER TABLE "mining_operations" ADD COLUMN "return_reason" text;--> statement-breakpoint
UPDATE "mining_operations" "o"
  SET "return_reason" = "e"."payload_json"->>'return_reason'
  FROM "domain_events" "e"
  WHERE "e"."event_type" = 'station.mining.rig.returned.v1'
    AND "e"."station_id" = "o"."station_id"
    AND "e"."payload_json"->>'operation_id' = "o"."id"::text
    AND ("e"."payload_json"->>'phase_started_at')::timestamptz = "o"."phase_started_at"
    AND "e"."payload_json"->>'return_reason' IS NOT NULL
    AND "o"."status" = 'returning'
    AND "o"."completed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "mining_operations_active_asteroid_idx" ON "mining_operations" USING btree ("asteroid_id") WHERE "mining_operations"."completed_at" is null;--> statement-breakpoint
ALTER TABLE "mining_operations" ADD CONSTRAINT "mining_operations_return_reason_chk" CHECK ("mining_operations"."return_reason" is null or ("mining_operations"."status" = 'returning' and "mining_operations"."return_reason" in ('cargo_full', 'asteroid_depleted', 'destination_occupied', 'destination_depleted')));