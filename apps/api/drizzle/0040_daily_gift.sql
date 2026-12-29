ALTER TYPE "public"."ledger_entry_kind" ADD VALUE 'daily_gift' BEFORE 'hub_sale';--> statement-breakpoint
CREATE TABLE "daily_gifts" (
	"player_id" uuid PRIMARY KEY NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL,
	"credits" integer NOT NULL,
	"resources" jsonb NOT NULL,
	CONSTRAINT "daily_gifts_credits_non_negative_chk" CHECK ("daily_gifts"."credits" >= 0)
);
--> statement-breakpoint
ALTER TABLE "daily_gifts" ADD CONSTRAINT "daily_gifts_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;