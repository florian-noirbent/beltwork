-- Roadmap item P5-02: the launch fixes the mining rate of an operation, the rig's mining speed
-- times the docks' rate multiplier at their level times the asteroid's yield multiplier, and
-- stores it, so the arrival and a recall read it from the operation. The two columns that nothing
-- read or wrote, `rig_power` and `distance_multiplier`, go.
--
-- Existing rows (roadmap section 3.8) keep the rate the code applied when they were launched: the
-- rig's `mining_speed_units_per_min` of `buildings.json` at that time, 60, with no multiplier.
-- The default only fills those rows; a launch always writes the rate.
ALTER TABLE "mining_operations" ADD COLUMN "mining_rate_units_per_min" double precision DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "mining_operations" ALTER COLUMN "mining_rate_units_per_min" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "mining_operations" DROP COLUMN "rig_power";--> statement-breakpoint
ALTER TABLE "mining_operations" DROP COLUMN "distance_multiplier";--> statement-breakpoint
ALTER TABLE "mining_operations" ADD CONSTRAINT "mining_operations_mining_rate_positive_chk" CHECK ("mining_operations"."mining_rate_units_per_min" > 0 and "mining_operations"."mining_rate_units_per_min" < 'Infinity'::double precision);
