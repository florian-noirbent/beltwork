ALTER TYPE "public"."trade_side" ADD VALUE 'deliver';--> statement-breakpoint
ALTER TABLE "trade_trips" DROP CONSTRAINT "trade_trips_legs_chk";--> statement-breakpoint
ALTER TABLE "trade_trips" ALTER COLUMN "hub_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD COLUMN "contract_id" uuid;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD COLUMN "contract_week_id" uuid;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD COLUMN "meet_x" double precision;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD COLUMN "meet_y" double precision;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_contract_week_id_contract_weeks_id_fk" FOREIGN KEY ("contract_week_id") REFERENCES "public"."contract_weeks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_contract_chk" CHECK (("trade_trip_lines"."side" in ('sale', 'purchase')) = ("trade_trip_lines"."contract_id" is null));--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_destination_chk" CHECK (("trade_trips"."hub_id" is null) <> ("trade_trips"."contract_week_id" is null));--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_meeting_point_chk" CHECK (("trade_trips"."meet_x" is null) = ("trade_trips"."contract_week_id" is null) and ("trade_trips"."meet_y" is null) = ("trade_trips"."contract_week_id" is null));--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_legs_chk" CHECK ("trade_trips"."arrive_at" >= "trade_trips"."launched_at" and "trade_trips"."return_at" >= "trade_trips"."arrive_at" and ("trade_trips"."hub_id" is null or "trade_trips"."return_at" - "trade_trips"."arrive_at" = "trade_trips"."arrive_at" - "trade_trips"."launched_at"));