-- Legacy Control4.RoundSRN: SRN totals are rounded to the naira (on at every store in KP, CPD and Abuja).
ALTER TABLE "Branch" ADD COLUMN "roundSrnTotal" BOOLEAN NOT NULL DEFAULT true;
