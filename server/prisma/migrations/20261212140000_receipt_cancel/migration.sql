-- Mobis MRNs and SRNs can be cancelled too (legacy MRN status C, SRN cancel = Y). A cancelled Mobis MRN lets go of
-- its MIT, which goes back in transit to be received on a new MRN; the MIT it was raised against stays on record.
ALTER TABLE "MaterialReceiptNote" ADD COLUMN "cancelledMitId" TEXT;

ALTER TABLE "MaterialReceiptNote"
  ADD CONSTRAINT "MaterialReceiptNote_cancelledMitId_fkey"
  FOREIGN KEY ("cancelledMitId") REFERENCES "MaterialInTransit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "MaterialReceiptNote_cancelledMitId_idx" ON "MaterialReceiptNote"("cancelledMitId");

-- A Mobis MRN names its MIT, or, once cancelled, the MIT it released.
ALTER TABLE "MaterialReceiptNote" DROP CONSTRAINT "MaterialReceiptNote_source_check";
ALTER TABLE "MaterialReceiptNote" ADD CONSTRAINT "MaterialReceiptNote_source_check" CHECK (
  ("source"::text = 'MOBIS' AND ("mitId" IS NOT NULL OR ("cancelledAt" IS NOT NULL AND "cancelledMitId" IS NOT NULL)) AND "stnId" IS NULL AND "vendor" IS NOT NULL)
  OR ("source"::text = 'BRANCH_TRANSFER' AND ("stnId" IS NOT NULL OR "stnReference" IS NOT NULL) AND "sourceBranchId" IS NOT NULL AND "mitId" IS NULL)
  OR ("source"::text = 'VENDOR' AND "vendorId" IS NOT NULL AND "vendor" IS NOT NULL AND "mitId" IS NULL AND "stnId" IS NULL AND "sourceBranchId" IS NULL)
);
