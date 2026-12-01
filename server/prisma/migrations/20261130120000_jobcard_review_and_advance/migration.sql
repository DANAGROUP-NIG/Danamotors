-- Job card corrections (30 Nov 2026).

-- 1. The advisor now types the advance in naira; the percentage of the customer total is kept to
--    12 decimal places so that amount converts back exactly (to the kobo, up to NGN 1 billion).
--    Widening keeps every existing value.
ALTER TABLE "Estimate" ALTER COLUMN "upfrontPaymentPercent" TYPE DECIMAL(16,12);

-- 2. There is no separate service engineer: the workshop manager reviews the technician's findings.
--    Jobs whose findings are waiting for review move to the workshop manager.
UPDATE "JobCard"
SET "stageOwnerRole" = 'WorkshopManager', "stageOwnerId" = NULL
WHERE "stage" = 'DIAGNOSIS' AND "stageOwnerRole" = 'Engineer';
