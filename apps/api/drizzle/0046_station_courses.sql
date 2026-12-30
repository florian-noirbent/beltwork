DROP INDEX "stations_x_y_idx";--> statement-breakpoint
ALTER TABLE "stations" ALTER COLUMN "x" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "stations" ALTER COLUMN "y" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "course_to_x" double precision;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "course_to_y" double precision;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "course_speed" double precision;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "course_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_course_complete_chk" CHECK (num_nulls("stations"."course_to_x", "stations"."course_to_y", "stations"."course_speed") in (0, 3) and ("stations"."course_started_at" is null or "stations"."course_to_x" is not null));--> statement-breakpoint
ALTER TABLE "stations" ADD CONSTRAINT "stations_course_speed_chk" CHECK ("stations"."course_speed" > 0);