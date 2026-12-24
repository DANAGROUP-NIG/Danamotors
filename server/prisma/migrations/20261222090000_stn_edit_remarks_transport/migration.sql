-- STN edits also record a remarks or transport mode change (legacy CSSTNEditLog RemarksOld/New, ModeofTransportOld/New).
ALTER TABLE "StockTransferNoteEdit" ADD COLUMN "oldRemarks" TEXT,
ADD COLUMN "newRemarks" TEXT,
ADD COLUMN "oldTransportMode" "TransportMode",
ADD COLUMN "newTransportMode" "TransportMode";
