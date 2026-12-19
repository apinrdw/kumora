-- The stored attachments whose index row names no blob yet: a whole copy
-- stored before each file was kept once at blobs/<sha256> (issue
-- apinrdw/kumora#1088, apps/dashboard/docs/adr/0187), or one whose pointer
-- the migration wrote and couldn't index. The attachment migration run
-- pages through them in key order; each it moves leaves the index, so a page
-- reads only what is left, never the ~600k stored rows. The terms are those
-- of UNMOVED in src/server/disclosures/disclosure-index.ts.
CREATE INDEX disclosure_attachment_unmoved
ON disclosure_attachment (disclosure_key, path)
WHERE stored_at IS NOT NULL AND object_key NOT LIKE 'blobs/%';
