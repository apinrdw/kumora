-- When storing a waiting attachment first failed, and its last failure's
-- message (spec apinrdw/kumora#854, ticket #860): IDX served the file and the
-- archive couldn't keep it. Apart from `first_failed_at` and `last_error`,
-- which are its downloads', so it never makes an attachment unavailable
-- (apps/dashboard/docs/adr/0150).
-- An ISO instant; both are null once it is stored.
ALTER TABLE disclosure_attachment ADD COLUMN storage_first_failed_at TEXT;

ALTER TABLE disclosure_attachment ADD COLUMN storage_error TEXT;

-- The waiting attachments that failed to be stored, longest ago first: a few
-- rows of the ~600k.
CREATE INDEX disclosure_attachment_storage_failed
ON disclosure_attachment (storage_first_failed_at)
WHERE storage_first_failed_at IS NOT NULL
AND stored_at IS NULL AND unavailable_at IS NULL;
