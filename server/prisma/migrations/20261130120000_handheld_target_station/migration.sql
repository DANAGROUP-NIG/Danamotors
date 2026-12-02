-- A handheld job may be sent to one station of the branch (legacy HHDCDownloadHead.StoreLocation); null = any station.
ALTER TABLE "HandheldDocument" ADD COLUMN "targetStationId" TEXT;

ALTER TABLE "HandheldDocument" ADD CONSTRAINT "HandheldDocument_targetStationId_fkey"
  FOREIGN KEY ("targetStationId") REFERENCES "HandheldStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
