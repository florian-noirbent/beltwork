CREATE TYPE "public"."shop_store" AS ENUM('web', 'apple', 'google');--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "store" "shop_store" DEFAULT 'web' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "store_transaction_id" text;--> statement-breakpoint
ALTER TABLE "purchases" ADD COLUMN "is_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vip_subscriptions" ADD COLUMN "store" "shop_store" DEFAULT 'web' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "purchases_store_transaction_unique_idx" ON "purchases" USING btree ("store","store_transaction_id");