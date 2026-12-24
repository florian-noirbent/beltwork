ALTER TABLE "players" ADD COLUMN "selected_profile_image_id" text;--> statement-breakpoint
UPDATE "players"
SET "selected_profile_image_id" = 'player_commander_' || lpad(((get_byte(decode(md5("id"::text), 'hex'), 0) % 16) + 1)::text, 2, '0')
WHERE "selected_profile_image_id" IS NULL;--> statement-breakpoint
ALTER TABLE "players" ALTER COLUMN "selected_profile_image_id" SET NOT NULL;
