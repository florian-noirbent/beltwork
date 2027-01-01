-- A bonus was half of the units delivered; it is now half of what they paid, rounded up.
UPDATE "contract_contributions" AS c
SET "reputation_bonus" = (c."units" * k."reward_per_unit" + 1) / 2
FROM "contracts" AS k
WHERE k."id" = c."contract_id" AND c."reputation_bonus" > 0;
