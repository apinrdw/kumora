-- Reopens each complete disclosure day an attachment still waits on (issue
-- apinrdw/kumora#1090): IDX listed one of its disclosures under another day,
-- whose listing indexed the attachment after the day became complete. In
-- production that is 2026-04-07 alone, waiting on 7 of ITMA's files. A run's
-- backfill takes a reopened day up and records it complete again once none
-- waits. Indexing reopens such a day from now on
-- (apps/dashboard/docs/adr/0136); the terms are those of WAITING in
-- src/server/disclosures/disclosure-index.ts.
UPDATE disclosure_day SET complete_at = NULL
WHERE complete_at IS NOT NULL AND EXISTS (
  SELECT 1 FROM disclosure_attachment AS a
  WHERE a.day = disclosure_day.day AND a.stored_at IS NULL AND a.unavailable_at IS NULL
);
