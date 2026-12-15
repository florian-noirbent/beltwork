-- Existing rows (roadmap section 3.8, D16): no code has ever written factory_jobs, and a row of the
-- old shape has no status, so every row is deleted before the new NOT NULL columns are added.
DELETE FROM "factory_jobs";--> statement-breakpoint
CREATE TYPE "public"."factory_blocked_reason" AS ENUM('storage_full', 'missing_inputs');--> statement-breakpoint
CREATE TYPE "public"."factory_job_status" AS ENUM('running', 'blocked', 'completed');--> statement-breakpoint
DROP INDEX "factory_jobs_station_completed_idx";--> statement-breakpoint
DROP INDEX "factory_jobs_completed_at_idx";--> statement-breakpoint
DROP INDEX "factory_jobs_due_at_idx";--> statement-breakpoint
DROP INDEX "factory_jobs_idempotency_key_unique_idx";--> statement-breakpoint
ALTER TABLE "factory_jobs" ALTER COLUMN "factory_building_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "factory_jobs" ALTER COLUMN "blueprint_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "status" "factory_job_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "blocked_reason" "factory_blocked_reason";--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "cycle_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "cycle_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "cycle_output_permille" integer;--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD COLUMN "output_remainder" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "factory_jobs_building_unique_idx" ON "factory_jobs" USING btree ("factory_building_id");--> statement-breakpoint
CREATE INDEX "factory_jobs_station_id_idx" ON "factory_jobs" USING btree ("station_id");--> statement-breakpoint
ALTER TABLE "factory_jobs" DROP COLUMN "selected_at";--> statement-breakpoint
ALTER TABLE "factory_jobs" DROP COLUMN "due_at";--> statement-breakpoint
ALTER TABLE "factory_jobs" DROP COLUMN "completed_at";--> statement-breakpoint
ALTER TABLE "factory_jobs" DROP COLUMN "idempotency_key";--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD CONSTRAINT "factory_jobs_cycle_chk" CHECK (("factory_jobs"."status" = 'running') = ("factory_jobs"."cycle_started_at" is not null)
        and ("factory_jobs"."status" = 'running') = ("factory_jobs"."cycle_duration_ms" is not null)
        and ("factory_jobs"."status" = 'running') = ("factory_jobs"."cycle_output_permille" is not null)
        and ("factory_jobs"."cycle_duration_ms" is null or "factory_jobs"."cycle_duration_ms" > 0)
        and ("factory_jobs"."cycle_output_permille" is null or "factory_jobs"."cycle_output_permille" >= 0));--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD CONSTRAINT "factory_jobs_blocked_reason_chk" CHECK (("factory_jobs"."status" = 'blocked') = ("factory_jobs"."blocked_reason" is not null));--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD CONSTRAINT "factory_jobs_target_chk" CHECK (case "factory_jobs"."status"
        when 'completed' then "factory_jobs"."target_cycles" is not null
          and "factory_jobs"."cycles_completed" = "factory_jobs"."target_cycles"
        else "factory_jobs"."target_cycles" is null or "factory_jobs"."cycles_completed" < "factory_jobs"."target_cycles"
      end);--> statement-breakpoint
ALTER TABLE "factory_jobs" ADD CONSTRAINT "factory_jobs_output_remainder_chk" CHECK (jsonb_typeof("factory_jobs"."output_remainder") = 'object'
        and not jsonb_path_exists("factory_jobs"."output_remainder",
          '$.* ? (@.type() != "number" || @ < 0 || @ > 999 || @ != @.floor())'));