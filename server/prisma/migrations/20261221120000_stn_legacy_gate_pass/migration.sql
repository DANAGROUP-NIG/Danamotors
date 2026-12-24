-- Migrated STNs keep the gate pass legacy issued with the STN itself (table 15 review, 2026-12-21). New STNs never fill it.
ALTER TABLE "StockTransferNote" ADD COLUMN "legacyGatePassNumber" TEXT;
CREATE INDEX "StockTransferNote_legacyGatePassNumber_idx" ON "StockTransferNote"("legacyGatePassNumber");
