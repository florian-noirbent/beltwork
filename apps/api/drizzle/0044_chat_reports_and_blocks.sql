CREATE TABLE "chat_blocks" (
	"player_id" uuid NOT NULL,
	"blocked_player_id" uuid NOT NULL,
	"blocked_name" text NOT NULL,
	"blocked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "chat_blocks_player_id_blocked_player_id_pk" PRIMARY KEY("player_id","blocked_player_id"),
	CONSTRAINT "chat_blocks_not_self_chk" CHECK ("chat_blocks"."player_id" <> "chat_blocks"."blocked_player_id")
);
--> statement-breakpoint
CREATE TABLE "chat_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"message_id" bigint NOT NULL,
	"reporter_id" uuid,
	"reported_player_id" uuid,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"token_hash" text
);
--> statement-breakpoint
ALTER TABLE "chat_messages" DROP CONSTRAINT "chat_messages_player_id_players_id_fk";
--> statement-breakpoint
ALTER TABLE "chat_standings" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_standings" ADD COLUMN "suspended_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_blocks" ADD CONSTRAINT "chat_blocks_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reports" ADD CONSTRAINT "chat_reports_reporter_id_players_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chat_reports_message_reporter_uq" ON "chat_reports" USING btree ("message_id","reporter_id");--> statement-breakpoint
CREATE UNIQUE INDEX "chat_reports_token_hash_uq" ON "chat_reports" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "chat_reports_reporter_idx" ON "chat_reports" USING btree ("reporter_id");--> statement-breakpoint
CREATE INDEX "chat_reports_reported_player_idx" ON "chat_reports" USING btree ("reported_player_id");--> statement-breakpoint
CREATE INDEX "chat_reports_created_at_idx" ON "chat_reports" USING btree ("created_at");