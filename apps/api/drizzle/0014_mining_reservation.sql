-- Decision D15 (ADR-0010): a launch reserves its haul on the asteroid, and arrival and completion
-- no longer read the asteroid. Several rigs may now work one asteroid, so the index that allowed
-- one miner per asteroid goes.
--
-- Existing rows (roadmap section 3.8) are brought to the new rule, so that no unit is created or
-- lost. Each active operation that has not taken its units yet reserves them now, from the units
-- the asteroid has left: first the rig that is mining (at most one per asteroid, by the dropped
-- index), which reserves what its completion would have taken, then the rigs flying out in launch
-- order, which reserve up to their cargo. An operation that gets nothing turns home on arrival.
-- The one-way flight time is read back from the stored phase times of the operations that still
-- need it: flying out, from the outbound phase, and mining, from the launch to the arrival.
ALTER TABLE "mining_operations" ADD COLUMN "travel_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mining_operations" ADD COLUMN "asteroid_remaining_units_at_launch" integer;--> statement-breakpoint
UPDATE "mining_operations" SET "travel_ms" = CASE "status"
    WHEN 'flying_to_destination' THEN coalesce(floor(extract(epoch FROM "phase_finish_at" - "phase_started_at") * 1000), 0)::integer
    WHEN 'mining' THEN floor(extract(epoch FROM "phase_started_at" - "started_at") * 1000)::integer
    ELSE 0
  END
  WHERE "completed_at" IS NULL AND "status" IN ('flying_to_destination', 'mining');--> statement-breakpoint
WITH "queue" AS (
  SELECT "o"."id", "o"."asteroid_id", "a"."remaining_units",
    CASE "o"."status" WHEN 'mining' THEN "o"."quantity_target" - "o"."quantity" ELSE "o"."cargo_capacity" END AS "wanted",
    row_number() OVER (PARTITION BY "o"."asteroid_id" ORDER BY "o"."status" = 'mining' DESC, "o"."started_at", "o"."id") AS "rank"
  FROM "mining_operations" "o" JOIN "asteroid" "a" ON "a"."id" = "o"."asteroid_id"
  WHERE "o"."completed_at" IS NULL AND "o"."status" IN ('flying_to_destination', 'mining')
), "ahead" AS (
  SELECT "id", "asteroid_id", "remaining_units", "wanted",
    coalesce(sum("wanted") OVER (PARTITION BY "asteroid_id" ORDER BY "rank" ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS "wanted_before"
  FROM "queue"
), "reservation" AS (
  SELECT "id", "asteroid_id",
    greatest(0, least("wanted", "remaining_units" - "wanted_before")) AS "units",
    greatest(0, "remaining_units" - "wanted_before" - "wanted") AS "left_after"
  FROM "ahead"
), "reserved_operations" AS (
  UPDATE "mining_operations" "o"
    SET "quantity_target" = "o"."quantity" + "r"."units", "asteroid_remaining_units_at_launch" = "r"."left_after"
    FROM "reservation" "r" WHERE "o"."id" = "r"."id"
)
UPDATE "asteroid" "a"
  SET "remaining_units" = "a"."remaining_units" - "t"."units",
    "is_depleted" = "a"."is_depleted" OR "a"."remaining_units" - "t"."units" = 0
  FROM (SELECT "asteroid_id", sum("units")::integer AS "units" FROM "reservation" GROUP BY "asteroid_id") "t"
  WHERE "a"."id" = "t"."asteroid_id";--> statement-breakpoint
DROP INDEX "mining_operations_active_asteroid_mining_unique_idx";--> statement-breakpoint
ALTER TABLE "mining_operations" DROP COLUMN "asteroid_remaining_units_at_mining_start";--> statement-breakpoint
ALTER TABLE "mining_operations" ADD CONSTRAINT "mining_operations_travel_ms_non_negative_chk" CHECK ("mining_operations"."travel_ms" >= 0);
