-- Roadmap item P6-18: a delivery line names the week of its contract, which must be the week of
-- its trip. Two composite foreign keys say so: the line's trip and week must be a trip of that
-- week, and its contract and week a contract of that week. They replace the plain foreign key on
-- `contract_id`. The unique indexes they reference are created first.
--
-- Existing rows (roadmap section 3.8): a delivery line takes the week of its trip. No route wrote
-- delivery lines before this migration, so only rows a test inserted can have one.
CREATE UNIQUE INDEX "contracts_id_contract_week_unique_idx" ON "contracts" USING btree ("id","contract_week_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trade_trips_id_contract_week_unique_idx" ON "trade_trips" USING btree ("id","contract_week_id");--> statement-breakpoint
ALTER TABLE "trade_trip_lines" DROP CONSTRAINT "trade_trip_lines_contract_id_contracts_id_fk";--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD COLUMN "contract_week_id" uuid;--> statement-breakpoint
UPDATE "trade_trip_lines" SET "contract_week_id" = "trade_trips"."contract_week_id" FROM "trade_trips" WHERE "trade_trips"."id" = "trade_trip_lines"."trip_id" AND "trade_trip_lines"."contract_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_trip_week_fk" FOREIGN KEY ("trip_id","contract_week_id") REFERENCES "public"."trade_trips"("id","contract_week_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_contract_week_fk" FOREIGN KEY ("contract_id","contract_week_id") REFERENCES "public"."contracts"("id","contract_week_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trade_trip_lines" ADD CONSTRAINT "trade_trip_lines_contract_week_chk" CHECK (("trade_trip_lines"."contract_id" is null) = ("trade_trip_lines"."contract_week_id" is null));
