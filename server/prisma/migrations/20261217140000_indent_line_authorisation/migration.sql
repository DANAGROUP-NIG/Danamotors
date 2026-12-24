-- Who authorised each indent line and when (legacy authorises per line, e.g. SM on an urgent line).
ALTER TABLE "BranchIndentLine" ADD COLUMN "authorisedBy" TEXT;
ALTER TABLE "BranchIndentLine" ADD COLUMN "authorisedAt" TIMESTAMP(3);
