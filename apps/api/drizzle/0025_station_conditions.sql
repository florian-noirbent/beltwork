CREATE TYPE "public"."station_condition_kind" AS ENUM('station_throttled', 'storage_over_capacity', 'resource_dry', 'factory_blocked');--> statement-breakpoint
CREATE TABLE "station_conditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"station_id" uuid NOT NULL,
	"kind" "station_condition_kind" NOT NULL,
	"building_id" uuid,
	"blueprint_key" text,
	"blocked_reason" "factory_blocked_reason",
	"resource_key" text,
	"opened_at" timestamp with time zone NOT NULL,
	"cleared_at" timestamp with time zone,
	"occurrences" integer NOT NULL,
	CONSTRAINT "station_conditions_subject_unique" UNIQUE NULLS NOT DISTINCT("station_id","kind","building_id","blueprint_key","blocked_reason","resource_key"),
	CONSTRAINT "station_conditions_occurrences_chk" CHECK ("station_conditions"."occurrences" >= 1),
	CONSTRAINT "station_conditions_cleared_chk" CHECK ("station_conditions"."cleared_at" is null or "station_conditions"."cleared_at" >= "station_conditions"."opened_at"),
	CONSTRAINT "station_conditions_subject_chk" CHECK (case "station_conditions"."kind"
        when 'factory_blocked' then "station_conditions"."building_id" is not null
          and "station_conditions"."blueprint_key" is not null
          and "station_conditions"."blocked_reason" is not null
          and "station_conditions"."resource_key" is null
        when 'resource_dry' then "station_conditions"."resource_key" is not null
          and "station_conditions"."building_id" is null
          and "station_conditions"."blueprint_key" is null
          and "station_conditions"."blocked_reason" is null
        else "station_conditions"."building_id" is null
          and "station_conditions"."blueprint_key" is null
          and "station_conditions"."blocked_reason" is null
          and "station_conditions"."resource_key" is null
      end)
);
--> statement-breakpoint
ALTER TABLE "station_conditions" ADD CONSTRAINT "station_conditions_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_conditions" ADD CONSTRAINT "station_conditions_building_id_station_buildings_id_fk" FOREIGN KEY ("building_id") REFERENCES "public"."station_buildings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "station_conditions" ("station_id", "kind", "building_id", "blueprint_key", "blocked_reason", "opened_at", "occurrences")
SELECT "factory_jobs"."station_id", 'factory_blocked', "factory_jobs"."factory_building_id", "factory_jobs"."blueprint_key", "factory_jobs"."blocked_reason", least("factory_jobs"."updated_at", "stations"."last_simulated_at"), 1
FROM "factory_jobs" INNER JOIN "stations" ON "stations"."id" = "factory_jobs"."station_id"
WHERE "factory_jobs"."status" = 'blocked';
