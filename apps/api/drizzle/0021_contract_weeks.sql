CREATE TABLE "contract_contributions" (
	"contract_id" uuid NOT NULL,
	"player_id" uuid,
	"units" bigint NOT NULL,
	"reached_at" timestamp with time zone NOT NULL,
	CONSTRAINT "contract_contributions_units_chk" CHECK ("contract_contributions"."units" between 1 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "contract_weeks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"entry_x" double precision NOT NULL,
	"entry_y" double precision NOT NULL,
	"exit_x" double precision NOT NULL,
	"exit_y" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contract_weeks_iso_week_chk" CHECK (date_trunc('week', "contract_weeks"."opens_at" at time zone 'UTC') = "contract_weeks"."opens_at" at time zone 'UTC' and "contract_weeks"."closes_at" = "contract_weeks"."opens_at" + interval '7 days')
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contract_week_id" uuid NOT NULL,
	"hub_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"reward_per_unit" bigint NOT NULL,
	"demand_units" bigint NOT NULL,
	"budget_credits" bigint NOT NULL,
	"active_player_days" integer NOT NULL,
	"committed_units" bigint DEFAULT 0 NOT NULL,
	"filled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contracts_terms_chk" CHECK ("contracts"."reward_per_unit" between 1 and 9007199254740991 and "contracts"."demand_units" between 1 and 9007199254740991 and "contracts"."budget_credits" between "contracts"."reward_per_unit" and 9007199254740991 and "contracts"."active_player_days" >= 1),
	CONSTRAINT "contracts_committed_units_chk" CHECK ("contracts"."committed_units" between 0 and "contracts"."demand_units"),
	CONSTRAINT "contracts_filled_at_chk" CHECK (("contracts"."filled_at" is not null) = ("contracts"."committed_units" = "contracts"."demand_units"))
);
--> statement-breakpoint
CREATE TABLE "player_connection_days" (
	"player_id" uuid NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "player_connection_days_player_id_day_pk" PRIMARY KEY("player_id","day")
);
--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "last_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contract_contributions" ADD CONSTRAINT "contract_contributions_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_contributions" ADD CONSTRAINT "contract_contributions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_contract_week_id_contract_weeks_id_fk" FOREIGN KEY ("contract_week_id") REFERENCES "public"."contract_weeks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_connection_days" ADD CONSTRAINT "player_connection_days_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contract_contributions_contract_player_unique_idx" ON "contract_contributions" USING btree ("contract_id","player_id");--> statement-breakpoint
CREATE INDEX "contract_contributions_leaderboard_idx" ON "contract_contributions" USING btree ("contract_id","units" DESC NULLS LAST,"reached_at","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contract_weeks_opens_at_unique_idx" ON "contract_weeks" USING btree ("opens_at");--> statement-breakpoint
CREATE UNIQUE INDEX "contracts_week_hub_resource_unique_idx" ON "contracts" USING btree ("contract_week_id","hub_id","resource_id");--> statement-breakpoint
CREATE INDEX "contracts_hub_resource_idx" ON "contracts" USING btree ("hub_id","resource_id");--> statement-breakpoint
CREATE INDEX "player_connection_days_day_idx" ON "player_connection_days" USING btree ("day");