-- Source records keep the real part number (15 Dec 2026).
--
-- A local, used or repaired version of a part (a source record, linked to its main part by sourceOfPartId) used
-- to get a made-up number: the main part's number with the source code appended (28113-2J000-F, 54651-U). From
-- now on it carries the main part's own number, and its source stays in partFlag. partCode is not touched: a
-- source record keeps "<number>-<source>" there as its internal unique code.
--
-- Uniqueness:
--   * SparePart_partNumber_partFlag_key: one record per number and source.
--   * SparePart_main_partNumber_key (partial): one main part per number, so two unrelated parts can still not
--     share a number under different flags. Source records are excluded; the existing
--     SparePart_sourceOfPartId_partFlag_key and the source record guard trigger keep one record per source of a
--     main part, with a flag different from the main part's.
--
-- Safe on live data, and cannot fail halfway (Postgres runs the whole file in one transaction):
--   * Before this migration every partNumber was unique, so no main part shares a number with another record.
--   * Only source records whose number is exactly "<main partNumber>-<partFlag>" are rewritten, and only when
--     no other record already has that number and flag (the NOT EXISTS guard), so the new unique index cannot
--     meet a duplicate. Every other source record keeps its number and is listed in a NOTICE below.

DROP INDEX "SparePart_partNumber_key";

UPDATE "SparePart" AS s
SET "partNumber" = m."partNumber", "updatedAt" = CURRENT_TIMESTAMP
FROM "SparePart" AS m
WHERE s."sourceOfPartId" = m."id"
  AND s."partNumber" = m."partNumber" || '-' || s."partFlag"
  AND NOT EXISTS (
    SELECT 1 FROM "SparePart" AS o
    WHERE o."id" <> s."id" AND o."partNumber" = m."partNumber" AND o."partFlag" = s."partFlag"
  );

CREATE UNIQUE INDEX "SparePart_partNumber_partFlag_key" ON "SparePart"("partNumber", "partFlag");
CREATE UNIQUE INDEX "SparePart_main_partNumber_key" ON "SparePart"("partNumber") WHERE "sourceOfPartId" IS NULL;

-- The handheld names the source the picker chose with "Pick another flag": the scanned number alone no longer
-- tells a source record from its main part.
ALTER TABLE "HandheldDocumentLine" ADD COLUMN "scannedPartFlag" TEXT;

-- Source records left with their own number (they did not follow "<main>-<flag>"). Run this query after the
-- deploy to see them:
--   SELECT s."partNumber", s."partFlag", m."partNumber" AS "mainPartNumber"
--   FROM "SparePart" s JOIN "SparePart" m ON m."id" = s."sourceOfPartId"
--   WHERE s."partNumber" <> m."partNumber" ORDER BY m."partNumber", s."partFlag";
DO $$
DECLARE
  r RECORD;
  n INTEGER := 0;
BEGIN
  FOR r IN
    SELECT s."partNumber" AS source_number, s."partFlag" AS flag, m."partNumber" AS main_number
    FROM "SparePart" s JOIN "SparePart" m ON m."id" = s."sourceOfPartId"
    WHERE s."partNumber" <> m."partNumber"
    ORDER BY m."partNumber", s."partFlag"
  LOOP
    n := n + 1;
    RAISE NOTICE 'Source record % (source %) of main part % kept its number', r.source_number, r.flag, r.main_number;
  END LOOP;
  RAISE NOTICE '% source record(s) kept their own number', n;
END $$;
