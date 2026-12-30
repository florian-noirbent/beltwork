-- The characters written before had a backstory and spoke from inside the game's world. The model
-- writes a new one at the start of each bot's next session.
UPDATE "bot_players" SET "character" = NULL;
--> statement-breakpoint
-- `chats` is drawn when a bot is created. The share of bots that chat has grown by about 15 points.
UPDATE "bot_players" SET "chats" = "chats" OR random() < 0.2;
