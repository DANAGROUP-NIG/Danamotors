-- ============================================================
-- Year-end snapshot (gap analysis §7, optional item): when the books are closed, the closing stock (dealer
-- rate and FIFO) and party outstanding as on the closed date are saved for the auditors. A snapshot is
-- never changed or deleted: a trigger refuses both. Reopening and closing again takes a new one.
-- Additive and idempotent.
-- ============================================================

CREATE TABLE IF NOT EXISTS "YearEndSnapshot" (
    "id" TEXT NOT NULL,
    "closedUpTo" DATE NOT NULL,
    "branchId" TEXT,
    "branchName" TEXT,
    "sections" JSONB NOT NULL,
    "takenById" TEXT,
    "takenByName" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "YearEndSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "YearEndSnapshot_closedUpTo_idx" ON "YearEndSnapshot"("closedUpTo");

CREATE OR REPLACE FUNCTION year_end_snapshot_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'YEAR_END_SNAPSHOT_FROZEN: A year-end snapshot cannot be changed or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS year_end_snapshot_frozen ON "YearEndSnapshot";
CREATE TRIGGER year_end_snapshot_frozen BEFORE UPDATE OR DELETE ON "YearEndSnapshot"
    FOR EACH ROW EXECUTE FUNCTION year_end_snapshot_frozen();
