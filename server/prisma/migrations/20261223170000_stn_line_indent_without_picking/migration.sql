-- Legacy STNs supplied indents without a picking list (table 16 review, 2026-12-21; user 2026-12-23): an STN line may
-- name the indent line it supplied with no picking line. A picking line still needs its indent line.
ALTER TABLE "StockTransferNoteLine" DROP CONSTRAINT "StockTransferNoteLine_source_check";
ALTER TABLE "StockTransferNoteLine" ADD CONSTRAINT "StockTransferNoteLine_source_check"
  CHECK ("pickingLineId" IS NULL OR "indentLineId" IS NOT NULL);
