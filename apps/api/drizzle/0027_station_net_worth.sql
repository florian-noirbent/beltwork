CREATE TABLE "station_net_worth" (
	"station_id" uuid PRIMARY KEY NOT NULL,
	"player_id" uuid NOT NULL,
	"net_worth" bigint NOT NULL,
	"credits" bigint NOT NULL,
	"inventory_credits" bigint NOT NULL,
	"freighter_cargo_credits" bigint NOT NULL,
	"buildings_credits" bigint NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "station_net_worth_parts_chk" CHECK ("station_net_worth"."credits" between 0 and 9007199254740991
        and "station_net_worth"."inventory_credits" between 0 and 9007199254740991
        and "station_net_worth"."freighter_cargo_credits" between 0 and 9007199254740991
        and "station_net_worth"."buildings_credits" between 0 and 9007199254740991
        and "station_net_worth"."net_worth" = least("station_net_worth"."credits" + "station_net_worth"."inventory_credits"
          + "station_net_worth"."freighter_cargo_credits" + "station_net_worth"."buildings_credits", 9007199254740991))
);
--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD CONSTRAINT "station_net_worth_station_id_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."stations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD CONSTRAINT "station_net_worth_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "station_net_worth_player_id_unique_idx" ON "station_net_worth" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "station_net_worth_board_idx" ON "station_net_worth" USING btree ("net_worth" DESC NULLS FIRST,"player_id");