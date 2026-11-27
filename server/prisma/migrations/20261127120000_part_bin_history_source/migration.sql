-- Part bin history: where each bin change came from (legacy PartBinHistory.ChangeFrom: P = Part
-- Master, B = stock taking bin update), so the Part Bin Location History report can filter by it as
-- the legacy Bin Location Updation Mismatch report did. Additive: existing rows default to Part Master.
CREATE TYPE "BinChangeSource" AS ENUM ('PART_MASTER', 'STOCK_TAKE');

ALTER TABLE "PartBinHistory" ADD COLUMN "source" "BinChangeSource" NOT NULL DEFAULT 'PART_MASTER',
ADD COLUMN "stockTakeId" TEXT;

ALTER TABLE "PartBinHistory" ADD CONSTRAINT "PartBinHistory_stockTakeId_fkey" FOREIGN KEY ("stockTakeId") REFERENCES "StockTake"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: a bin update writes its history rows in the same transaction that stamps the batch's
-- binsUpdatedAt, so a change of a part in that batch, at its branch, in the minutes before the stamp
-- came from the stock taking.
UPDATE "PartBinHistory" h
SET "source" = 'STOCK_TAKE', "stockTakeId" = t."id"
FROM "StockTake" t
WHERE t."binsUpdatedAt" IS NOT NULL
  AND h."branchId" = t."branchId"
  AND h."changedAt" BETWEEN t."binsUpdatedAt" - INTERVAL '5 minutes' AND t."binsUpdatedAt" + INTERVAL '5 seconds'
  AND EXISTS (SELECT 1 FROM "StockTakeLine" l WHERE l."stockTakeId" = t."id" AND l."partId" = h."partId");
