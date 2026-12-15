-- Existing rows (ADR-0004, roadmap section 3.8): a fractional amount is truncated to its whole
-- units, and an amount above 9007199254740991 (the largest safe integer, which numeric(20,4) can
-- exceed) is lowered to it, so that every row passes the new check.
ALTER TABLE "station_inventory" ALTER COLUMN "amount" SET DATA TYPE bigint USING least(trunc("amount"), 9007199254740991)::bigint;--> statement-breakpoint
ALTER TABLE "station_inventory" ALTER COLUMN "amount" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "station_inventory" ADD COLUMN "consumption_remainder" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "station_inventory" ADD CONSTRAINT "station_inventory_amount_safe_integer_chk" CHECK ("station_inventory"."amount" <= 9007199254740991);--> statement-breakpoint
ALTER TABLE "station_inventory" ADD CONSTRAINT "station_inventory_consumption_remainder_range_chk" CHECK ("station_inventory"."consumption_remainder" >= 0 and "station_inventory"."consumption_remainder" < 1000000);
