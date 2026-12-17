-- Which branches the sidebar branch switcher lists. Store locations inside a branch (Virtual Godown, Scrap Godown...)
-- keep their stock and stay in store pickers and stock views, but staff work at the branch, so they are left out.
ALTER TABLE "Branch" ADD COLUMN "showInSwitcher" BOOLEAN NOT NULL DEFAULT true;

UPDATE "Branch" SET "showInSwitcher" = false WHERE "parentBranchId" IS NOT NULL;
