CREATE TYPE "EstimateReviewStatus" AS ENUM ('LEGACY', 'DRAFT', 'ESTIMATE_PENDING_APPROVAL', 'ESTIMATE_APPROVED', 'ESTIMATE_REJECTED');
CREATE TYPE "EstimateDiscountType" AS ENUM ('PERCENTAGE', 'VALUE');

ALTER TABLE "Estimate"
  ADD COLUMN "reviewStatus" "EstimateReviewStatus" NOT NULL DEFAULT 'LEGACY',
  ADD COLUMN "reviewRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reviewedById" TEXT,
  ADD COLUMN "reviewedAt" TIMESTAMP(3),
  ADD COLUMN "rejectionRemark" TEXT;
ALTER TABLE "Estimate" ALTER COLUMN "reviewStatus" SET DEFAULT 'DRAFT';

ALTER TABLE "EstimateLine"
  ADD COLUMN "discountType" "EstimateDiscountType",
  ADD COLUMN "discountValue" DECIMAL(18, 2),
  ADD COLUMN "grossAmount" DECIMAL(18, 2),
  ADD COLUMN "discountAmount" DECIMAL(18, 2),
  ADD COLUMN "netAmount" DECIMAL(18, 2),
  ADD COLUMN "vatRate" DECIMAL(5, 2),
  ADD COLUMN "vatAmount" DECIMAL(18, 2),
  ADD COLUMN "lineTotal" DECIMAL(18, 2);
