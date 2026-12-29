DROP INDEX "station_buildings_station_slot_unique_idx";--> statement-breakpoint
-- Deferred to the commit, so that two buildings can swap their slots row by row.
ALTER TABLE "station_buildings" ADD CONSTRAINT "station_buildings_station_slot_unique" UNIQUE("station_id","slot_index") DEFERRABLE INITIALLY DEFERRED;
