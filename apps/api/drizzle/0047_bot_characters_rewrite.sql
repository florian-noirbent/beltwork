-- The characters written before had a backstory and spoke from inside the game's world. The model
-- writes a new one at the start of each bot's next session.
UPDATE "bot_players" SET "character" = NULL;
