CREATE TYPE "public"."hub_trade_kind" AS ENUM('sale', 'purchase', 'retune');--> statement-breakpoint
CREATE TABLE "hub_commodities" (
	"hub_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"stock" bigint NOT NULL,
	"target_stock" bigint NOT NULL,
	"max_stock" bigint NOT NULL,
	"base_price" bigint NOT NULL,
	"elasticity" double precision NOT NULL,
	"spread" double precision NOT NULL,
	"hub_buys" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hub_commodities_hub_id_resource_id_pk" PRIMARY KEY("hub_id","resource_id"),
	CONSTRAINT "hub_commodities_stock_chk" CHECK ("hub_commodities"."stock" >= 0 and "hub_commodities"."stock" <= 9007199254740991),
	CONSTRAINT "hub_commodities_parameters_chk" CHECK ("hub_commodities"."target_stock" >= 1 and "hub_commodities"."max_stock" >= 1 and "hub_commodities"."base_price" >= 1 and "hub_commodities"."elasticity" > 0 and "hub_commodities"."spread" >= 0 and "hub_commodities"."spread" < 2)
);
--> statement-breakpoint
CREATE TABLE "hub_trades" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "hub_trades_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"hub_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"kind" "hub_trade_kind" NOT NULL,
	"quantity" bigint NOT NULL,
	"total_credits" bigint NOT NULL,
	"stock_after" bigint NOT NULL,
	"spot_price_before" double precision,
	"spot_price_after" double precision NOT NULL,
	"previous_target_stock" bigint,
	"previous_max_stock" bigint,
	"previous_base_price" bigint,
	"previous_elasticity" double precision,
	"previous_spread" double precision,
	"previous_hub_buys" boolean,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "hub_trades_quantity_chk" CHECK (case when "hub_trades"."kind" = 'retune' then "hub_trades"."quantity" = 0 and "hub_trades"."total_credits" = 0 and "hub_trades"."spot_price_before" is not null else "hub_trades"."quantity" >= 1 and "hub_trades"."total_credits" >= 0 and "hub_trades"."spot_price_before" is null end),
	CONSTRAINT "hub_trades_previous_parameters_chk" CHECK (num_nulls("hub_trades"."previous_target_stock", "hub_trades"."previous_max_stock", "hub_trades"."previous_base_price", "hub_trades"."previous_elasticity", "hub_trades"."previous_spread", "hub_trades"."previous_hub_buys") = case when "hub_trades"."kind" = 'retune' then 0 else 6 end),
	CONSTRAINT "hub_trades_amounts_chk" CHECK ("hub_trades"."quantity" <= 9007199254740991 and "hub_trades"."total_credits" <= 9007199254740991 and "hub_trades"."stock_after" >= 0 and "hub_trades"."stock_after" <= 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "hubs" (
	"id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "hub_id" text;--> statement-breakpoint
ALTER TABLE "hub_commodities" ADD CONSTRAINT "hub_commodities_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hub_trades" ADD CONSTRAINT "hub_trades_hub_commodity_fk" FOREIGN KEY ("hub_id","resource_id") REFERENCES "public"."hub_commodities"("hub_id","resource_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hub_trades_hub_resource_occurred_idx" ON "hub_trades" USING btree ("hub_id","resource_id","occurred_at","id");--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_hub_id_hubs_id_fk" FOREIGN KEY ("hub_id") REFERENCES "public"."hubs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_hub_kind_unique_idx" ON "accounts" USING btree ("hub_id","kind") WHERE "accounts"."hub_id" is not null;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_hub_account_has_hub_chk" CHECK (("accounts"."kind" in ('hub', 'contract')) = ("accounts"."hub_id" is not null));