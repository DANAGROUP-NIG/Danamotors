-- Legacy SRNs migrated without their STN: the receipt is kept as legacy has it, with the sender's STN reference as
-- text. Every SRN still names its sending branch; one with no STN must say why (stnReference).
ALTER TABLE "MaterialReceiptNote" ADD COLUMN "stnReference" TEXT;

ALTER TABLE "MaterialReceiptNote" DROP CONSTRAINT "MaterialReceiptNote_source_check";
ALTER TABLE "MaterialReceiptNote" ADD CONSTRAINT "MaterialReceiptNote_source_check" CHECK (
  ("source"::text = 'MOBIS' AND "mitId" IS NOT NULL AND "stnId" IS NULL AND "vendor" IS NOT NULL)
  OR ("source"::text = 'BRANCH_TRANSFER' AND ("stnId" IS NOT NULL OR "stnReference" IS NOT NULL) AND "sourceBranchId" IS NOT NULL AND "mitId" IS NULL)
  OR ("source"::text = 'VENDOR' AND "vendorId" IS NOT NULL AND "vendor" IS NOT NULL AND "mitId" IS NULL AND "stnId" IS NULL AND "sourceBranchId" IS NULL)
);
