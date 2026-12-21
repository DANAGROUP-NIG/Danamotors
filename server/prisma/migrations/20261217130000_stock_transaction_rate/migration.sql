-- Rate a stock movement was valued at (stock adjustments keep the dealer rate they were posted at).
ALTER TABLE "StockTransaction" ADD COLUMN "rate" DOUBLE PRECISION;
