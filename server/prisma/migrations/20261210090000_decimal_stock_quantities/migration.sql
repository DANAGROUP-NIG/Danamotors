-- Legacy stores stock quantities as float (PARTBAL.curstock and every document quantity), so litres of oil,
-- coolant and fuel carry decimals. Stock and document quantities become double precision like legacy; whole
-- numbers stay the rule for parts whose unit of measure does not allow decimals (UOM master), checked in the app.

-- The annual stock-take freeze trigger names InventoryStock.quantity: recreated around the type change.
DROP TRIGGER IF EXISTS "InventoryStock_stock_take_freeze" ON "InventoryStock";

ALTER TABLE "BranchIndentLine" ALTER COLUMN "urgentQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "stockQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "stockOrderQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "requestedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "approvedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "backOrderQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "dispatchedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "currentStock" TYPE DOUBLE PRECISION, ALTER COLUMN "cancelledQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "CounterSaleReturnLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "CustomerOrder" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "CustomerOrderLine" ALTER COLUMN "orderedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "pickedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "handheldCheckedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "billedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "cancelledQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "DispatchChallan" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "DispatchChallanLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "returnedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "DispatchChallanReturn" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "DispatchChallanReturnLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "HandheldDocumentLine" ALTER COLUMN "expectedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "InterBranchTransferItem" ALTER COLUMN "requestedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "dispatchedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "receivedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "InventoryStock" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "reservedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "minimumStock" TYPE DOUBLE PRECISION, ALTER COLUMN "maximumStock" TYPE DOUBLE PRECISION;
ALTER TABLE "InvoiceLine" ALTER COLUMN "returnedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "MaterialInTransit" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "MaterialInTransitLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "orderedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "receivedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "shortQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "MaterialReceiptNote" ALTER COLUMN "totalReceived" TYPE DOUBLE PRECISION, ALTER COLUMN "totalDamaged" TYPE DOUBLE PRECISION, ALTER COLUMN "totalShort" TYPE DOUBLE PRECISION;
ALTER TABLE "MaterialReceiptLine" ALTER COLUMN "receivedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "shortQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "returnedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "PartIssuance" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "PartRequisitionLine" ALTER COLUMN "quantityRequired" TYPE DOUBLE PRECISION, ALTER COLUMN "quantityIssued" TYPE DOUBLE PRECISION;
ALTER TABLE "PartReturn" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "PickingListLine" ALTER COLUMN "availableQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "pickedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "PurchaseRequest" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTakeCount" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTakeLine" ALTER COLUMN "systemStock" TYPE DOUBLE PRECISION, ALTER COLUMN "countedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "stockAtCount" TYPE DOUBLE PRECISION, ALTER COLUMN "adjustedQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTransaction" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTransferNote" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTransferNoteEdit" ALTER COLUMN "oldQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "newQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "StockTransferNoteLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION, ALTER COLUMN "receivedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "damagedQuantity" TYPE DOUBLE PRECISION, ALTER COLUMN "shortQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "TransferCase" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "TransferCaseLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;
ALTER TABLE "VendorReturn" ALTER COLUMN "totalQuantity" TYPE DOUBLE PRECISION;
ALTER TABLE "VendorReturnLine" ALTER COLUMN "quantity" TYPE DOUBLE PRECISION;

CREATE TRIGGER "InventoryStock_stock_take_freeze"
  BEFORE INSERT OR UPDATE OF "quantity" ON "InventoryStock"
  FOR EACH ROW EXECUTE FUNCTION stock_take_freeze();
-- Whole units unless the part's unit of measure allows decimals (legacy unitmast.decimalallow, our UOM master
-- attribute decimalAllowed). Every stock movement writes a StockTransaction, so the rule is kept here for all
-- modules. The migration loader sets app.legacy_load to load legacy's own fractional history as it is.
CREATE OR REPLACE FUNCTION stock_whole_units() RETURNS trigger AS $$
DECLARE
  part TEXT;
  unit TEXT;
BEGIN
  IF NEW."quantity" = trunc(NEW."quantity") OR current_setting('app.legacy_load', true) = 'on' THEN
    RETURN NEW;
  END IF;
  SELECT p."partNumber", p."uom" INTO part, unit FROM "SparePart" p WHERE p."id" = NEW."partId";
  IF EXISTS (
    SELECT 1 FROM "WorkshopMaster" w
     WHERE w."kind" = 'UOM' AND upper(trim(w."code")) = upper(trim(unit))
       AND COALESCE((w."attributes"->>'decimalAllowed')::boolean, false)
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'WHOLE_UNITS: Part % is counted in whole units (%). Enter a whole quantity, not %.', part, COALESCE(unit, 'no unit'), abs(NEW."quantity");
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "StockTransaction_whole_units" ON "StockTransaction";
CREATE TRIGGER "StockTransaction_whole_units"
  BEFORE INSERT OR UPDATE OF "quantity" ON "StockTransaction"
  FOR EACH ROW EXECUTE FUNCTION stock_whole_units();

-- Quantities are kept to two decimals, as entered: increments done in double precision (0.1 + 0.2) are rounded
-- back on every write, so balances never drift. The columns to round are the trigger's arguments.
CREATE OR REPLACE FUNCTION round_quantities() RETURNS trigger AS $$
DECLARE
  j jsonb := to_jsonb(NEW);
  col text;
BEGIN
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF jsonb_typeof(j -> col) = 'number' THEN
      j := jsonb_set(j, ARRAY[col], to_jsonb(round((j ->> col)::numeric, 2)));
    END IF;
  END LOOP;
  NEW := jsonb_populate_record(NEW, j);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "BranchIndentLine_round_quantities" ON "BranchIndentLine";
CREATE TRIGGER "BranchIndentLine_round_quantities" BEFORE INSERT OR UPDATE ON "BranchIndentLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('urgentQuantity', 'stockQuantity', 'stockOrderQuantity', 'requestedQuantity', 'approvedQuantity', 'backOrderQuantity', 'dispatchedQuantity', 'currentStock', 'cancelledQuantity');
DROP TRIGGER IF EXISTS "CounterSaleReturnLine_round_quantities" ON "CounterSaleReturnLine";
CREATE TRIGGER "CounterSaleReturnLine_round_quantities" BEFORE INSERT OR UPDATE ON "CounterSaleReturnLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "CustomerOrder_round_quantities" ON "CustomerOrder";
CREATE TRIGGER "CustomerOrder_round_quantities" BEFORE INSERT OR UPDATE ON "CustomerOrder" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "CustomerOrderLine_round_quantities" ON "CustomerOrderLine";
CREATE TRIGGER "CustomerOrderLine_round_quantities" BEFORE INSERT OR UPDATE ON "CustomerOrderLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('orderedQuantity', 'pickedQuantity', 'handheldCheckedQuantity', 'billedQuantity', 'cancelledQuantity');
DROP TRIGGER IF EXISTS "DispatchChallan_round_quantities" ON "DispatchChallan";
CREATE TRIGGER "DispatchChallan_round_quantities" BEFORE INSERT OR UPDATE ON "DispatchChallan" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "DispatchChallanLine_round_quantities" ON "DispatchChallanLine";
CREATE TRIGGER "DispatchChallanLine_round_quantities" BEFORE INSERT OR UPDATE ON "DispatchChallanLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity', 'returnedQuantity');
DROP TRIGGER IF EXISTS "DispatchChallanReturn_round_quantities" ON "DispatchChallanReturn";
CREATE TRIGGER "DispatchChallanReturn_round_quantities" BEFORE INSERT OR UPDATE ON "DispatchChallanReturn" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "DispatchChallanReturnLine_round_quantities" ON "DispatchChallanReturnLine";
CREATE TRIGGER "DispatchChallanReturnLine_round_quantities" BEFORE INSERT OR UPDATE ON "DispatchChallanReturnLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "HandheldDocumentLine_round_quantities" ON "HandheldDocumentLine";
CREATE TRIGGER "HandheldDocumentLine_round_quantities" BEFORE INSERT OR UPDATE ON "HandheldDocumentLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('expectedQuantity', 'quantity', 'damagedQuantity');
DROP TRIGGER IF EXISTS "InterBranchTransferItem_round_quantities" ON "InterBranchTransferItem";
CREATE TRIGGER "InterBranchTransferItem_round_quantities" BEFORE INSERT OR UPDATE ON "InterBranchTransferItem" FOR EACH ROW EXECUTE FUNCTION round_quantities('requestedQuantity', 'dispatchedQuantity', 'receivedQuantity');
DROP TRIGGER IF EXISTS "InventoryStock_round_quantities" ON "InventoryStock";
CREATE TRIGGER "InventoryStock_round_quantities" BEFORE INSERT OR UPDATE ON "InventoryStock" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity', 'reservedQuantity', 'minimumStock', 'maximumStock');
DROP TRIGGER IF EXISTS "InvoiceLine_round_quantities" ON "InvoiceLine";
CREATE TRIGGER "InvoiceLine_round_quantities" BEFORE INSERT OR UPDATE ON "InvoiceLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('returnedQuantity');
DROP TRIGGER IF EXISTS "MaterialInTransit_round_quantities" ON "MaterialInTransit";
CREATE TRIGGER "MaterialInTransit_round_quantities" BEFORE INSERT OR UPDATE ON "MaterialInTransit" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "MaterialInTransitLine_round_quantities" ON "MaterialInTransitLine";
CREATE TRIGGER "MaterialInTransitLine_round_quantities" BEFORE INSERT OR UPDATE ON "MaterialInTransitLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity', 'orderedQuantity', 'receivedQuantity', 'damagedQuantity', 'shortQuantity');
DROP TRIGGER IF EXISTS "MaterialReceiptNote_round_quantities" ON "MaterialReceiptNote";
CREATE TRIGGER "MaterialReceiptNote_round_quantities" BEFORE INSERT OR UPDATE ON "MaterialReceiptNote" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalReceived', 'totalDamaged', 'totalShort');
DROP TRIGGER IF EXISTS "MaterialReceiptLine_round_quantities" ON "MaterialReceiptLine";
CREATE TRIGGER "MaterialReceiptLine_round_quantities" BEFORE INSERT OR UPDATE ON "MaterialReceiptLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('receivedQuantity', 'damagedQuantity', 'shortQuantity', 'returnedQuantity');
DROP TRIGGER IF EXISTS "PartIssuance_round_quantities" ON "PartIssuance";
CREATE TRIGGER "PartIssuance_round_quantities" BEFORE INSERT OR UPDATE ON "PartIssuance" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "PartRequisitionLine_round_quantities" ON "PartRequisitionLine";
CREATE TRIGGER "PartRequisitionLine_round_quantities" BEFORE INSERT OR UPDATE ON "PartRequisitionLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantityRequired', 'quantityIssued');
DROP TRIGGER IF EXISTS "PartReturn_round_quantities" ON "PartReturn";
CREATE TRIGGER "PartReturn_round_quantities" BEFORE INSERT OR UPDATE ON "PartReturn" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "PickingListLine_round_quantities" ON "PickingListLine";
CREATE TRIGGER "PickingListLine_round_quantities" BEFORE INSERT OR UPDATE ON "PickingListLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('availableQuantity', 'pickedQuantity');
DROP TRIGGER IF EXISTS "PurchaseRequest_round_quantities" ON "PurchaseRequest";
CREATE TRIGGER "PurchaseRequest_round_quantities" BEFORE INSERT OR UPDATE ON "PurchaseRequest" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "StockTakeCount_round_quantities" ON "StockTakeCount";
CREATE TRIGGER "StockTakeCount_round_quantities" BEFORE INSERT OR UPDATE ON "StockTakeCount" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity', 'damagedQuantity');
DROP TRIGGER IF EXISTS "StockTakeLine_round_quantities" ON "StockTakeLine";
CREATE TRIGGER "StockTakeLine_round_quantities" BEFORE INSERT OR UPDATE ON "StockTakeLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('systemStock', 'countedQuantity', 'damagedQuantity', 'stockAtCount', 'adjustedQuantity');
DROP TRIGGER IF EXISTS "StockTransaction_round_quantities" ON "StockTransaction";
CREATE TRIGGER "StockTransaction_round_quantities" BEFORE INSERT OR UPDATE ON "StockTransaction" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "StockTransferNote_round_quantities" ON "StockTransferNote";
CREATE TRIGGER "StockTransferNote_round_quantities" BEFORE INSERT OR UPDATE ON "StockTransferNote" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "StockTransferNoteEdit_round_quantities" ON "StockTransferNoteEdit";
CREATE TRIGGER "StockTransferNoteEdit_round_quantities" BEFORE INSERT OR UPDATE ON "StockTransferNoteEdit" FOR EACH ROW EXECUTE FUNCTION round_quantities('oldQuantity', 'newQuantity');
DROP TRIGGER IF EXISTS "StockTransferNoteLine_round_quantities" ON "StockTransferNoteLine";
CREATE TRIGGER "StockTransferNoteLine_round_quantities" BEFORE INSERT OR UPDATE ON "StockTransferNoteLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity', 'receivedQuantity', 'damagedQuantity', 'shortQuantity');
DROP TRIGGER IF EXISTS "TransferCase_round_quantities" ON "TransferCase";
CREATE TRIGGER "TransferCase_round_quantities" BEFORE INSERT OR UPDATE ON "TransferCase" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "TransferCaseLine_round_quantities" ON "TransferCaseLine";
CREATE TRIGGER "TransferCaseLine_round_quantities" BEFORE INSERT OR UPDATE ON "TransferCaseLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
DROP TRIGGER IF EXISTS "VendorReturn_round_quantities" ON "VendorReturn";
CREATE TRIGGER "VendorReturn_round_quantities" BEFORE INSERT OR UPDATE ON "VendorReturn" FOR EACH ROW EXECUTE FUNCTION round_quantities('totalQuantity');
DROP TRIGGER IF EXISTS "VendorReturnLine_round_quantities" ON "VendorReturnLine";
CREATE TRIGGER "VendorReturnLine_round_quantities" BEFORE INSERT OR UPDATE ON "VendorReturnLine" FOR EACH ROW EXECUTE FUNCTION round_quantities('quantity');
