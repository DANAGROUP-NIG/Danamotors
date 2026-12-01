BEGIN;

ALTER TABLE "JobCard"
    ADD COLUMN IF NOT EXISTS "depositReceiptId" TEXT,
    ADD COLUMN IF NOT EXISTS "estimatedHours" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "progress" INTEGER DEFAULT 0;

ALTER TABLE "JobCard" ALTER COLUMN "progress" SET DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS "JobCard_depositReceiptId_key"
    ON "JobCard" ("depositReceiptId");

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = '"JobCard"'::regclass
          AND conname = 'JobCard_depositReceiptId_fkey'
    ) THEN
        ALTER TABLE "JobCard"
            ADD CONSTRAINT "JobCard_depositReceiptId_fkey"
            FOREIGN KEY ("depositReceiptId") REFERENCES "Receipt" ("id")
            ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END;
$$;

COMMIT;
