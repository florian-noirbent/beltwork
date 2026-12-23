CREATE TYPE "public"."bot_session_status" AS ENUM('running', 'completed', 'interrupted', 'failed');--> statement-breakpoint
CREATE TYPE "public"."bot_status" AS ENUM('active', 'retired');--> statement-breakpoint
CREATE TABLE "bot_actions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bot_actions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"session_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"kind" text NOT NULL,
	"outcome" text NOT NULL,
	"code" text,
	"reason" text NOT NULL,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_ai_calls" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bot_ai_calls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"session_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"system_prompt" text NOT NULL,
	"prompt" text NOT NULL,
	"response_text" text,
	"parsed" jsonb,
	"error" text,
	"input_tokens" integer,
	"cached_input_tokens" integer,
	"output_tokens" integer,
	"started_at" timestamp with time zone NOT NULL,
	"latency_ms" integer NOT NULL,
	"memory_before" text NOT NULL,
	"memory_after" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bot_players" (
	"player_id" uuid PRIMARY KEY NOT NULL,
	"profile_id" text NOT NULL,
	"status" "bot_status" DEFAULT 'active' NOT NULL,
	"chats" boolean NOT NULL,
	"memory" text DEFAULT '' NOT NULL,
	"strategy" jsonb,
	"last_chat_message_id" bigint,
	"next_session_at" timestamp with time zone,
	"next_session_minutes" integer,
	"created_at" timestamp with time zone NOT NULL,
	"retired_at" timestamp with time zone,
	"retired_reason" text
);
--> statement-breakpoint
CREATE TABLE "bot_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"status" "bot_session_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"planned_end_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
ALTER TABLE "bot_actions" ADD CONSTRAINT "bot_actions_session_id_bot_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."bot_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_ai_calls" ADD CONSTRAINT "bot_ai_calls_session_id_bot_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."bot_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_players" ADD CONSTRAINT "bot_players_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bot_sessions" ADD CONSTRAINT "bot_sessions_player_id_bot_players_player_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."bot_players"("player_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bot_actions_session_idx" ON "bot_actions" USING btree ("session_id","id");--> statement-breakpoint
CREATE INDEX "bot_ai_calls_session_idx" ON "bot_ai_calls" USING btree ("session_id","id");--> statement-breakpoint
CREATE INDEX "bot_ai_calls_started_idx" ON "bot_ai_calls" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "bot_players_status_next_session_idx" ON "bot_players" USING btree ("status","next_session_at");--> statement-breakpoint
CREATE INDEX "bot_sessions_player_started_idx" ON "bot_sessions" USING btree ("player_id","started_at");--> statement-breakpoint
CREATE INDEX "bot_sessions_started_idx" ON "bot_sessions" USING btree ("started_at");