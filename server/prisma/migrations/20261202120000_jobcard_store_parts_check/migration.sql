-- Store parts check in the job card flow (2 Dec 2026). Additive only: a new stage, store answers on
-- finding items, the parts check record and the advisor's price queries to the store.
-- CreateEnum
CREATE TYPE "PartStockAnswer" AS ENUM ('IN_STOCK', 'PARTLY_IN_STOCK', 'ORDER_REQUIRED', 'NOT_AVAILABLE');

-- CreateEnum
CREATE TYPE "PartChangeReason" AS ENUM ('ALTERNATE', 'PART_NUMBER', 'CHEAPER_OPTION');

-- CreateEnum
CREATE TYPE "JobPartsQueryStatus" AS ENUM ('OPEN', 'ANSWERED', 'WITHDRAWN');

-- AlterEnum
ALTER TYPE "JobStage" ADD VALUE IF NOT EXISTS 'PARTS_CHECK' AFTER 'DIAGNOSIS';

-- AlterTable
ALTER TABLE "JobFindingItem" ADD COLUMN     "changeReason" "PartChangeReason",
ADD COLUMN     "expectedAt" TIMESTAMP(3),
ADD COLUMN     "requestedDescription" TEXT,
ADD COLUMN     "requestedPartId" TEXT,
ADD COLUMN     "requestedQuantity" DECIMAL(12,2),
ADD COLUMN     "stockAnswer" "PartStockAnswer",
ADD COLUMN     "stockAvailable" DECIMAL(12,2),
ADD COLUMN     "storeCheckedAt" TIMESTAMP(3),
ADD COLUMN     "storeCheckedById" TEXT,
ADD COLUMN     "storeNote" TEXT;

-- CreateTable
CREATE TABLE "JobPartsCheck" (
    "jobCardId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "sentById" TEXT NOT NULL,
    "answeredAt" TIMESTAMP(3),
    "answeredById" TEXT,
    "storeNote" TEXT,
    "returnedAt" TIMESTAMP(3),
    "returnedById" TEXT,
    "returnedNote" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JobPartsCheck_pkey" PRIMARY KEY ("jobCardId")
);

-- CreateTable
CREATE TABLE "JobPartsQuery" (
    "id" TEXT NOT NULL,
    "jobCardId" TEXT NOT NULL,
    "estimateId" TEXT NOT NULL,
    "status" "JobPartsQueryStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT NOT NULL,
    "askedById" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredById" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answerNote" TEXT,
    "requestId" TEXT NOT NULL,

    CONSTRAINT "JobPartsQuery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobPartsQueryLine" (
    "id" TEXT NOT NULL,
    "queryId" TEXT NOT NULL,
    "findingItemId" TEXT,
    "sparePartId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(12,2) NOT NULL,
    "rate" DECIMAL(18,2) NOT NULL,
    "noOption" BOOLEAN NOT NULL DEFAULT false,
    "storeNote" TEXT,
    "appliedPartId" TEXT,
    "appliedAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JobPartsQueryLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobPartsQueryOption" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "sparePartId" TEXT NOT NULL,
    "note" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "JobPartsQueryOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JobPartsQuery_requestId_key" ON "JobPartsQuery"("requestId");

-- CreateIndex
CREATE INDEX "JobPartsQuery_jobCardId_askedAt_idx" ON "JobPartsQuery"("jobCardId", "askedAt");

-- CreateIndex
CREATE INDEX "JobPartsQueryLine_queryId_sortOrder_idx" ON "JobPartsQueryLine"("queryId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "JobPartsQueryOption_lineId_sparePartId_key" ON "JobPartsQueryOption"("lineId", "sparePartId");

-- AddForeignKey
ALTER TABLE "JobFindingItem" ADD CONSTRAINT "JobFindingItem_storeCheckedById_fkey" FOREIGN KEY ("storeCheckedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsCheck" ADD CONSTRAINT "JobPartsCheck_jobCardId_fkey" FOREIGN KEY ("jobCardId") REFERENCES "JobCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsCheck" ADD CONSTRAINT "JobPartsCheck_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsCheck" ADD CONSTRAINT "JobPartsCheck_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsCheck" ADD CONSTRAINT "JobPartsCheck_returnedById_fkey" FOREIGN KEY ("returnedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQuery" ADD CONSTRAINT "JobPartsQuery_jobCardId_fkey" FOREIGN KEY ("jobCardId") REFERENCES "JobCard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQuery" ADD CONSTRAINT "JobPartsQuery_estimateId_fkey" FOREIGN KEY ("estimateId") REFERENCES "Estimate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQuery" ADD CONSTRAINT "JobPartsQuery_askedById_fkey" FOREIGN KEY ("askedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQuery" ADD CONSTRAINT "JobPartsQuery_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQueryLine" ADD CONSTRAINT "JobPartsQueryLine_queryId_fkey" FOREIGN KEY ("queryId") REFERENCES "JobPartsQuery"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQueryLine" ADD CONSTRAINT "JobPartsQueryLine_findingItemId_fkey" FOREIGN KEY ("findingItemId") REFERENCES "JobFindingItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JobPartsQueryOption" ADD CONSTRAINT "JobPartsQueryOption_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "JobPartsQueryLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

