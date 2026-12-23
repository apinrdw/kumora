-- The fields backfill reaches every stored Indonesian version, back to IDX's
-- first disclosure day, not only those from 1 April 2026 (ticket
-- apinrdw/kumora#1101), so each disclosure can be categorized from the index
-- (spec apinrdw/kumora#1099). The terms are FIELDS_PENDING's in
-- src/server/disclosures/disclosure-index.ts.
DROP INDEX disclosure_version_fields_pending;

CREATE INDEX disclosure_version_fields_pending ON disclosure_version (day)
WHERE language = 'id' AND fields IS NULL;
