-- Legacy bin moves made on the old handheld while checking an MIT (2011–2019) join the part bin history.
ALTER TYPE "BinChangeSource" ADD VALUE IF NOT EXISTS 'MIT_RECEIPT';
ALTER TABLE "PartBinHistory" ADD COLUMN "mitId" TEXT;
ALTER TABLE "PartBinHistory" ADD CONSTRAINT "PartBinHistory_mitId_fkey" FOREIGN KEY ("mitId") REFERENCES "MaterialInTransit"("id") ON DELETE SET NULL ON UPDATE CASCADE;
