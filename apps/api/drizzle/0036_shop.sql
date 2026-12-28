CREATE TYPE "public"."purchase_status" AS ENUM('open', 'processing', 'paid', 'refunded', 'expired', 'failed');--> statement-breakpoint
ALTER TYPE "public"."ledger_entry_kind" ADD VALUE 'shop_grant' BEFORE 'hub_sale';--> statement-breakpoint
CREATE TABLE "purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid,
	"deal_id" text NOT NULL,
	"deal_name" text NOT NULL,
	"credits" bigint NOT NULL,
	"resources" jsonb NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"status" "purchase_status" DEFAULT 'open' NOT NULL,
	"checkout_session_id" text,
	"checkout_client_secret" text,
	"payment_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "purchases_amount_positive_chk" CHECK ("purchases"."amount_cents" > 0),
	CONSTRAINT "purchases_credits_non_negative_chk" CHECK ("purchases"."credits" >= 0),
	CONSTRAINT "purchases_paid_at_status_chk" CHECK (("purchases"."paid_at" is not null) = ("purchases"."status" in ('paid', 'refunded')))
);
--> statement-breakpoint
CREATE TABLE "shop_offers" (
	"player_id" uuid NOT NULL,
	"deal_id" text NOT NULL,
	"shown_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "shop_offers_pkey" PRIMARY KEY("player_id","deal_id"),
	CONSTRAINT "shop_offers_interval_chk" CHECK ("shop_offers"."ends_at" > "shop_offers"."shown_at")
);
--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "vip_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_offers" ADD CONSTRAINT "shop_offers_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchases_player_idx" ON "purchases" USING btree ("player_id","deal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_unfinished_unique_idx" ON "purchases" USING btree ("player_id","deal_id") WHERE "purchases"."status" in ('open', 'processing');--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_checkout_session_unique_idx" ON "purchases" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE INDEX "purchases_payment_idx" ON "purchases" USING btree ("payment_id");