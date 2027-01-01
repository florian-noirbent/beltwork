DROP INDEX "station_net_worth_board_idx";--> statement-breakpoint
ALTER TABLE "contract_contributions" ADD COLUMN "reputation_bonus" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD COLUMN "mars_reputation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD COLUMN "moon_reputation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD COLUMN "reputation_score" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD COLUMN "score" bigint GENERATED ALWAYS AS (least(net_worth + reputation_score, 9007199254740991)) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "contract_contributions_player_idx" ON "contract_contributions" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX "station_net_worth_score_idx" ON "station_net_worth" USING btree ("score" DESC NULLS FIRST,"player_id");--> statement-breakpoint
ALTER TABLE "contract_contributions" ADD CONSTRAINT "contract_contributions_reputation_bonus_chk" CHECK ("contract_contributions"."reputation_bonus" >= 0);--> statement-breakpoint
ALTER TABLE "station_net_worth" ADD CONSTRAINT "station_net_worth_reputation_chk" CHECK ("station_net_worth"."mars_reputation" >= 0 and "station_net_worth"."moon_reputation" >= 0
        and "station_net_worth"."reputation_score" between 0 and 9007199254740991);