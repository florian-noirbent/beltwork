CREATE TYPE "public"."account_kind" AS ENUM('wallet', 'transit', 'hub', 'contract', 'treasury');--> statement-breakpoint
CREATE TYPE "public"."ledger_entry_kind" AS ENUM('starting_grant', 'hub_sale', 'contract_reward', 'hub_purchase', 'commission', 'transit_release');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "account_kind" NOT NULL,
	"player_id" uuid,
	"balance" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_system_account_has_no_player_chk" CHECK ("accounts"."kind" in ('wallet', 'transit') or "accounts"."player_id" is null),
	CONSTRAINT "accounts_balance_non_negative_chk" CHECK ("accounts"."balance" >= 0 or "accounts"."kind" in ('hub', 'contract', 'treasury')),
	CONSTRAINT "accounts_balance_safe_integer_chk" CHECK ("accounts"."balance" between -9007199254740991 and 9007199254740991)
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ledger_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"transaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" "ledger_entry_kind" NOT NULL,
	"amount" bigint NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_amount_chk" CHECK ("ledger_entries"."amount" <> 0 and "ledger_entries"."amount" between -9007199254740991 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_player_kind_unique_idx" ON "accounts" USING btree ("player_id","kind") WHERE "accounts"."player_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_treasury_unique_idx" ON "accounts" USING btree ("kind") WHERE "accounts"."kind" = 'treasury';--> statement-breakpoint
CREATE INDEX "ledger_entries_transaction_id_idx" ON "ledger_entries" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_account_effective_idx" ON "ledger_entries" USING btree ("account_id","effective_at","id");--> statement-breakpoint
CREATE INDEX "ledger_entries_effective_at_idx" ON "ledger_entries" USING btree ("effective_at");--> statement-breakpoint

-- The ledger is append-only (ADR-0008, section 3): no row of ledger_entries is ever changed or
-- deleted. TRUNCATE, which only a database reset or a test runs, is not a row operation and stays
-- possible.
CREATE FUNCTION "ledger_entries_refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only: % refused', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "ledger_entries_append_only"
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW EXECUTE FUNCTION "ledger_entries_refuse_change"();--> statement-breakpoint

-- Every ledger transaction sums to zero (ADR-0008, section 3). The check is deferred to the commit,
-- so a transaction may insert its rows in any order, and runs once for each inserted row.
CREATE FUNCTION "ledger_entries_check_balanced"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  total numeric;
BEGIN
  SELECT sum("amount") INTO total FROM "ledger_entries" WHERE "transaction_id" = NEW."transaction_id";
  IF total <> 0 THEN
    RAISE EXCEPTION 'ledger transaction % does not sum to zero (sum %)', NEW."transaction_id", total
      USING ERRCODE = 'check_violation', CONSTRAINT = 'ledger_entries_balanced_transaction';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "ledger_entries_balanced_transaction"
  AFTER INSERT ON "ledger_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION "ledger_entries_check_balanced"();
