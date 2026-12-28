CREATE TYPE "public"."vip_subscription_status" AS ENUM('active', 'past_due', 'cancelled', 'ended');--> statement-breakpoint
CREATE TABLE "vip_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid,
	"purchase_id" uuid NOT NULL,
	"subscription_id" text NOT NULL,
	"customer_id" text,
	"payment_id" text,
	"status" "vip_subscription_status" NOT NULL,
	"paid_until" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchases" RENAME COLUMN "deal_id" TO "product_id";--> statement-breakpoint
ALTER TABLE "purchases" RENAME COLUMN "deal_name" TO "product_name";--> statement-breakpoint
DROP INDEX "purchases_player_idx";--> statement-breakpoint
DROP INDEX "purchases_unfinished_unique_idx";--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "waiting_builds" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stations" ADD COLUMN "waiting_trips" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "vip_subscriptions" ADD CONSTRAINT "vip_subscriptions_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vip_subscriptions" ADD CONSTRAINT "vip_subscriptions_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vip_subscriptions_player_idx" ON "vip_subscriptions" USING btree ("player_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "vip_subscriptions_purchase_unique_idx" ON "vip_subscriptions" USING btree ("purchase_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vip_subscriptions_subscription_unique_idx" ON "vip_subscriptions" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "vip_subscriptions_payment_idx" ON "vip_subscriptions" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "purchases_player_idx" ON "purchases" USING btree ("player_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_unfinished_unique_idx" ON "purchases" USING btree ("player_id","product_id") WHERE "purchases"."status" in ('open', 'processing');