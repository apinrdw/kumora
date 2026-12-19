-- IDX's HTTP status for an attachment's last failed download: null when that
-- download got no answer (a timeout, a broken connection), and once it is
-- stored. An attachment IDX last answered 404 is not found: never stuck, and
-- newly unavailable without asking for attention
-- (apps/dashboard/docs/adr/0183-a-not-found-attachment-never-asks-for-attention.md).
ALTER TABLE disclosure_attachment ADD COLUMN last_status INTEGER;

-- The failures recorded before it, read back from their message, which
-- store-attachment.ts writes as `IDX answered <status>`.
UPDATE disclosure_attachment
SET last_status = CAST(substr(last_error, 14) AS INTEGER)
WHERE stored_at IS NULL AND last_error GLOB 'IDX answered [0-9][0-9][0-9]';
