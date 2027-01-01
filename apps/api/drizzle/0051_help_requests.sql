ALTER TYPE "public"."trade_side" ADD VALUE 'help';--> statement-breakpoint
CREATE TABLE "help_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid,
	"resources" jsonb NOT NULL,
	"reputation" bigint NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"sender_player_id" uuid,
	"sent_at" timestamp with time zone,
	"arrive_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	CONSTRAINT "help_requests_reputation_chk" CHECK ("help_requests"."reputation" >= 0),
	CONSTRAINT "help_requests_sent_chk" CHECK (("help_requests"."sent_at" is null) = ("help_requests"."arrive_at" is null) and ("help_requests"."sent_at" is not null or ("help_requests"."sender_player_id" is null and "help_requests"."received_at" is null)) and "help_requests"."arrive_at" >= "help_requests"."sent_at" and "help_requests"."sent_at" < "help_requests"."expires_at"),
	CONSTRAINT "help_requests_expiry_chk" CHECK ("help_requests"."expires_at" > "help_requests"."requested_at")
);
--> statement-breakpoint
ALTER TABLE "station_net_worth" DROP CONSTRAINT "station_net_worth_reputation_chk";--> statement-breakpoint
ALTER TABLE "trade_trip_lines" DROP CONSTRAINT "trade_trip_lines_contract_chk";--> statement-breakpoint
ALTER TABLE "trade_trips" DROP CONSTRAINT "trade_trips_destination_chk";--> statement-breakpoint
ALTER TABLE "trade_trips" DROP CONSTRAINT "trade_trips_meeting_point_chk";--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD COLUMN "belt_reputation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_trips" ADD COLUMN "help_request_id" uuid;--> statement-breakpoint
ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_requests" ADD CONSTRAINT "help_requests_sender_player_id_players_id_fk" FOREIGN KEY ("sender_player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "help_requests_open_idx" ON "help_requests" USING btree ("player_id","expires_at") WHERE "help_requests"."sent_at" is null;--> statement-breakpoint
CREATE INDEX "help_requests_incoming_idx" ON "help_requests" USING btree ("player_id") WHERE "help_requests"."sent_at" is not null and "help_requests"."received_at" is null;--> statement-breakpoint
CREATE INDEX "help_requests_player_requested_idx" ON "help_requests" USING btree ("player_id","requested_at");--> statement-breakpoint
CREATE INDEX "help_requests_sender_idx" ON "help_requests" USING btree ("sender_player_id");--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_help_request_id_help_requests_id_fk" FOREIGN KEY ("help_request_id") REFERENCES "public"."help_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD CONSTRAINT "station_net_worth_reputation_chk" CHECK ("station_net_worth"."mars_reputation" >= 0 and "station_net_worth"."moon_reputation" >= 0 and "station_net_worth"."belt_reputation" >= 0
        and "station_net_worth"."reputation_score" between 0 and 9007199254740991);--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_contract_chk" CHECK (("trade_trip_lines"."side"::text = 'deliver') = ("trade_trip_lines"."contract_id" is not null));--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_destination_chk" CHECK (num_nonnulls("trade_trips"."hub_id", "trade_trips"."contract_week_id", "trade_trips"."help_request_id") = 1);--> statement-breakpoint
ALTER TABLE "trade_trips" ADD CONSTRAINT "trade_trips_meeting_point_chk" CHECK (("trade_trips"."meet_x" is null) = ("trade_trips"."hub_id" is not null) and ("trade_trips"."meet_y" is null) = ("trade_trips"."hub_id" is not null));