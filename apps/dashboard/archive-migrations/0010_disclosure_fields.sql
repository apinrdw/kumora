-- What each Indonesian disclosure version says of itself (spec
-- apinrdw/kumora#835, ticket #846), so the index answers which stored
-- disclosures are register reports without opening the bucket. Null for an
-- English version, and for an Indonesian one not read yet.

-- IDX's Kode_Emiten without its padding: a stock, fund, bond or broker code.
-- Null when IDX names none.
ALTER TABLE disclosure_version ADD COLUMN stock_code TEXT;

ALTER TABLE disclosure_version ADD COLUMN title TEXT;

-- IDX's Form_Id, as 10000; null when IDX names none.
ALTER TABLE disclosure_version ADD COLUMN form_id TEXT;

-- Whether the columns above were read: 'unreadable' leaves them null, and
-- fields_error says why. Null while they aren't read yet.
ALTER TABLE disclosure_version ADD COLUMN fields TEXT
CHECK (fields IN ('read', 'unreadable'));

ALTER TABLE disclosure_version ADD COLUMN fields_error TEXT;

-- Whether the Indonesian version lists the attachment as its main one (1) or
-- not (0), by IDX's IsAttachment; null while no Indonesian version that
-- lists it is read.
ALTER TABLE disclosure_attachment ADD COLUMN is_main INTEGER
CHECK (is_main IN (0, 1));

-- The versions the backfill reads (FIELDS_PENDING in
-- src/server/disclosures/disclosure-index.ts, the same terms). A run already
-- under way when this lands may still index a version without its fields;
-- it is among them.
CREATE INDEX disclosure_version_fields_pending ON disclosure_version (day)
WHERE language = 'id' AND fields IS NULL AND day >= '2026-04-01';

-- The register reports (IS_REGISTER_REPORT there, the same terms): a range
-- of titles, for a correction's ends in " (KOREKSI)".
CREATE INDEX disclosure_version_register_report ON disclosure_version (day)
WHERE language = 'id'
AND title >= 'Laporan Bulanan Registrasi Pemegang Efek'
AND title < 'Laporan Bulanan Registrasi Pemegang Efel';
