-- The file a read of a register report or an ownership change read: its
-- main attachment's SHA-256 (ticket apinrdw/kumora#1144). A parse run reads
-- one again when its current revision's main file is another stored file,
-- and never for a read recorded before this, which has none.
-- Decision: a disclosure version keeps every revision IDX lists
-- (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
ALTER TABLE register_report_read ADD COLUMN file_sha256 TEXT;

ALTER TABLE ownership_change_read ADD COLUMN file_sha256 TEXT;
