CREATE TABLE "chat_standings" (
	"player_id" uuid PRIMARY KEY NOT NULL,
	"recent_attempts" timestamp with time zone[] DEFAULT '{}'::timestamptz[] NOT NULL,
	"ban_count" integer DEFAULT 0 NOT NULL,
	"banned_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "chat_standings" ADD CONSTRAINT "chat_standings_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;