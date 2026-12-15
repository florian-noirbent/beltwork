CREATE TYPE "public"."trade_side" AS ENUM('sale', 'purchase');--> statement-breakpoint
CREATE TYPE "public"."trade_trip_phase" AS ENUM('outbound', 'returning', 'completed');--> statement-breakpoint
CREATE TABLE "trade_trip_lines" (
	"trip_id" uuid NOT NULL,
	"resource_id" text NOT NULL,
	"side" "trade_side" NOT NULL,
	"quantity" bigint NOT NULL,
	"total_credits" bigint NOT NULL,
	"commission_credits" bigint NOT NULL,
	CONSTRAINT "trade_trip_lines_trip_id_resource_id_pk" PRIMARY KEY("trip_id","resource_id"),
	CONSTRAINT "trade_trip_lines_amounts_chk" CHECK ("trade_trip_lines"."quantity" between 1 and 9007199254740991 and "trade_trip_lines"."total_credits" between 0 and 9007199254740991 and "trade_trip_lines"."commission_credits" between 0 and "trade_trip_lines"."total_credits"),
	CONSTRAINT "trade_trip_lines_purchase_commission_chk" CHECK ("trade_trip_lines"."side" = 'sale' or "trade_trip_lines"."commission_credits" = 0)
);
--> statement-breakpoint
CREATE TABLE "trade_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"station_id" uuid NOT NULL,
	"hub_id" text NOT NULL,
	"phase" "trade_trip_phase" NOT NULL,
	"launched_at" timestamp with time zone NOT NULL,
	"arrive_at" timestamp with time zone NOT NULL,
	"return_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trade_trips_legs_chk" CHECK ("trade_trips"."arrive_at" >= "trade_trips"."launched_at" and "trade_trips"."return_at" - "trade_trips"."arrive_at" = "trade_trips"."arrive_at" - "trade_trips"."launched_at")
);
--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_trip_id_trade_trips_id_fk" FOREIGN KEY ("trip_id") REFERENCES "public"."trade_trips"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trade_trips_station_active_idx" ON "trade_trips" USING btree ("station_id") WHERE "trade_trips"."phase" <> 'completed';