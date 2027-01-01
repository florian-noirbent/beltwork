-- A bonus counted half of the units delivered; the reputation now matches the payout in credits.
UPDATE "contract_contributions" AS c
SET "reputation_bonus" = c."reputation_bonus" * k."reward_per_unit"
FROM "contracts" AS k
WHERE k."id" = c."contract_id" AND c."reputation_bonus" > 0;
