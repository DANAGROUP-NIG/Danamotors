-- Repeat jobs that legacy flagged but nobody ever reviewed (15 Dec 2026).
--
-- Legacy Kia Plaza stopped recording repeat reasons in January 2022, so the migration brings over thousands of
-- flagged repeats with no review. Those older than 90 days before the cutover load as NOT_REVIEWED: they still count
-- as repeats (legacy flagged them), but they stay out of the review queue, which defaults to PENDING_REVIEW. A
-- reviewer can still open one and give reasons, which moves it to CONFIRMED or NOT_REPEAT as usual.
ALTER TYPE "RepeatJobStatus" ADD VALUE IF NOT EXISTS 'NOT_REVIEWED';
