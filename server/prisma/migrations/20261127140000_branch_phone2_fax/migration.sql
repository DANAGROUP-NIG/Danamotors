-- Legacy Branch / Company Master Phone(2) and Fax on each branch. Additive.
ALTER TABLE "Branch" ADD COLUMN "phone2" TEXT;
ALTER TABLE "Branch" ADD COLUMN "fax" TEXT;
