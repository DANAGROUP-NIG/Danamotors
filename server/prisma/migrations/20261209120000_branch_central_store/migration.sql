-- The Central Parts Department is marked on its branch instead of being recognised by name or code.
ALTER TABLE "Branch" ADD COLUMN "isCentralStore" BOOLEAN NOT NULL DEFAULT false;

-- Legacy store location DH is CPD.
UPDATE "Branch" SET "isCentralStore" = true WHERE "code" = 'DH';

-- No DH branch: fall back to the one branch named CPD / Central Parts Department, if exactly one.
UPDATE "Branch" SET "isCentralStore" = true
WHERE NOT EXISTS (SELECT 1 FROM "Branch" WHERE "isCentralStore")
  AND lower(trim("name")) IN ('cpd', 'central parts department')
  AND (SELECT count(*) FROM "Branch" WHERE lower(trim("name")) IN ('cpd', 'central parts department')) = 1;

-- At most one branch is the central store.
CREATE UNIQUE INDEX "Branch_one_central_store" ON "Branch"("isCentralStore") WHERE "isCentralStore";
