CREATE TYPE "public"."building_status" AS ENUM('constructing', 'idle', 'upgrading');--> statement-breakpoint
ALTER TABLE "station_buildings" ADD COLUMN "status" "building_status" DEFAULT 'idle' NOT NULL;--> statement-breakpoint
ALTER TABLE "station_buildings" ADD COLUMN "finish_at" timestamp with time zone;--> statement-breakpoint
-- Existing rows (roadmap item P2-02): a row without an upgrade start is idle, the column default,
-- and a row with one is upgrading. Every upgrade so far lasted the fixed 60 seconds of
-- BUILDING_UPGRADE_DURATION_MS, from which the API derived the finish until now. No existing row
-- is under construction: the build command added every building at level 1.
UPDATE "station_buildings" SET "status" = 'upgrading', "finish_at" = "upgrade_started_at" + interval '60 seconds' WHERE "upgrade_started_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "station_buildings" ADD CONSTRAINT "station_buildings_level_status_chk" CHECK ("station_buildings"."level" >= 0 and ("station_buildings"."level" = 0) = ("station_buildings"."status" = 'constructing'));--> statement-breakpoint
ALTER TABLE "station_buildings" ADD CONSTRAINT "station_buildings_timer_status_chk" CHECK (("station_buildings"."status" = 'idle' and "station_buildings"."upgrade_started_at" is null and "station_buildings"."finish_at" is null) or ("station_buildings"."status" <> 'idle' and "station_buildings"."upgrade_started_at" is not null and "station_buildings"."finish_at" is not null and "station_buildings"."finish_at" > "station_buildings"."upgrade_started_at"));