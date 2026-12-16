-- Cases and packing lists for counter sales (legacy CPD CaseHeader / CaseDetail Trantype CC / PC, used 2011 to
-- March 2024). Legacy keeps STN and counter-sale cases in one table told apart by Trantype; here the same tables
-- point at either an STN or a counter sale, never both and never neither. One case and packing-number series and
-- one gate pass series serve both, as in legacy.

-- Cases: an STN or a counter sale.
ALTER TABLE "TransferCase" ALTER COLUMN "stnId" DROP NOT NULL;
ALTER TABLE "TransferCase" ADD COLUMN "counterSaleId" TEXT;
ALTER TABLE "TransferCase" ADD CONSTRAINT "TransferCase_counterSaleId_fkey"
  FOREIGN KEY ("counterSaleId") REFERENCES "CounterSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "TransferCase_counterSaleId_idx" ON "TransferCase"("counterSaleId");
ALTER TABLE "TransferCase" ADD CONSTRAINT "TransferCase_one_document" CHECK (num_nonnulls("stnId", "counterSaleId") = 1);

-- Case lines: an STN line or a bill line.
ALTER TABLE "TransferCaseLine" ALTER COLUMN "stnLineId" DROP NOT NULL;
ALTER TABLE "TransferCaseLine" ADD COLUMN "invoiceLineId" TEXT;
ALTER TABLE "TransferCaseLine" ADD CONSTRAINT "TransferCaseLine_invoiceLineId_fkey"
  FOREIGN KEY ("invoiceLineId") REFERENCES "InvoiceLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "TransferCaseLine_invoiceLineId_idx" ON "TransferCaseLine"("invoiceLineId");
CREATE UNIQUE INDEX "TransferCaseLine_caseId_invoiceLineId_key" ON "TransferCaseLine"("caseId", "invoiceLineId");
ALTER TABLE "TransferCaseLine" ADD CONSTRAINT "TransferCaseLine_one_line" CHECK (num_nonnulls("stnLineId", "invoiceLineId") = 1);

-- Packing lists: one per STN or per counter sale.
ALTER TABLE "PackingList" ALTER COLUMN "stnId" DROP NOT NULL;
ALTER TABLE "PackingList" ADD COLUMN "counterSaleId" TEXT;
ALTER TABLE "PackingList" ADD CONSTRAINT "PackingList_counterSaleId_fkey"
  FOREIGN KEY ("counterSaleId") REFERENCES "CounterSale"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "PackingList_counterSaleId_key" ON "PackingList"("counterSaleId");
ALTER TABLE "PackingList" ADD CONSTRAINT "PackingList_one_document" CHECK (num_nonnulls("stnId", "counterSaleId") = 1);
