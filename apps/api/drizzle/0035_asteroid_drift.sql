DROP INDEX "asteroid_x_y_idx";--> statement-breakpoint
ALTER TABLE "asteroid" ADD COLUMN "drift_x" double precision DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "asteroid" ADD COLUMN "drift_y" double precision DEFAULT 0 NOT NULL;