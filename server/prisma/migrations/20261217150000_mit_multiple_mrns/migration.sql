-- An MIT can carry several MRNs: legacy MITs part-received on one MRN take their other lines on a later MRN.
DROP INDEX IF EXISTS "MaterialReceiptNote_mitId_key";
CREATE INDEX IF NOT EXISTS "MaterialReceiptNote_mitId_idx" ON "MaterialReceiptNote"("mitId");
