-- SparePart.taxForm is dropped (user, 2026-12-17). Nothing read it: MRNs, STNs, counter sales and vendor returns
-- each choose their own tax form on the document, and legacy partmast has no tax form column.
ALTER TABLE "SparePart" DROP COLUMN "taxForm";
