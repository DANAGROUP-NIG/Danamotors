-- Cancelled MRNs: the record and its number stay; stock is reversed by a dated movement and the MRN drops out of
-- registers and totals. Legacy MRNs with status C load cancelled.
ALTER TABLE "MaterialReceiptNote"
  ADD COLUMN "cancelledAt" TIMESTAMP(3),
  ADD COLUMN "cancelledById" TEXT,
  ADD COLUMN "cancelReason" TEXT;

ALTER TABLE "MaterialReceiptNote"
  ADD CONSTRAINT "MaterialReceiptNote_cancelledById_fkey"
  FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "MaterialReceiptNote_cancelledAt_idx" ON "MaterialReceiptNote"("cancelledAt");

-- A cancellation always says why.
ALTER TABLE "MaterialReceiptNote"
  ADD CONSTRAINT "MaterialReceiptNote_cancel_reason_check"
  CHECK ("cancelledAt" IS NULL OR "cancelReason" IS NOT NULL);
