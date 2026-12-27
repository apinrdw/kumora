-- The PDFs IDX published its daily holders-above-5% list in before its xlsx
-- reports, each a stored attachment of a disclosure, and the trading day its
-- table's title names: what an above-5% parse run picks a day's PDF by
-- (src/server/shareholding/above-5-disclosures.ts). Issue apinrdw/kumora#1175.
CREATE TABLE above_5_disclosure (
  disclosure_key TEXT NOT NULL,
  -- The attachment's path on IDX's site.
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  -- The version of the code that read its day (ABOVE_5_PDF_VERSION): a run
  -- reads the file again when it changes.
  reader_version INTEGER NOT NULL,
  -- YYYY-MM-DD; null when it couldn't be read, with why in `message`.
  data_date TEXT,
  message TEXT,
  -- An ISO instant.
  read_at TEXT NOT NULL,
  PRIMARY KEY (disclosure_key, path),
  CHECK ((data_date IS NULL) <> (message IS NULL))
) WITHOUT ROWID;

CREATE INDEX above_5_disclosure_by_day
ON above_5_disclosure (data_date, disclosure_key);
