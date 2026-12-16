-- Receipts of internal transfers are SRNs with their own number series (legacy "Stock Receipt From
-- Branches", countersale trantype R); vendor and Mobis receipts keep the MRN series. Both live in
-- MaterialReceiptNote, so a number is unique per source instead of across the table.
DROP INDEX IF EXISTS "MaterialReceiptNote_mrnNumber_key";
CREATE UNIQUE INDEX "MaterialReceiptNote_source_mrnNumber_key" ON "MaterialReceiptNote"("source", "mrnNumber");

-- Transfer receipts made before this change carry MRN-series numbers. Start each year's SRN series
-- after the highest of them so a new SRN never repeats one.
INSERT INTO "DocumentSequence" ("key", "value", "updatedAt")
SELECT 'SRN_' || LEFT("mrnNumber", 4), MAX(RIGHT("mrnNumber", 6)::int), CURRENT_TIMESTAMP
FROM "MaterialReceiptNote"
WHERE "source" = 'BRANCH_TRANSFER' AND "mrnNumber" ~ '^[0-9]{10}$'
GROUP BY LEFT("mrnNumber", 4)
ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("DocumentSequence"."value", EXCLUDED."value"), "updatedAt" = CURRENT_TIMESTAMP;
