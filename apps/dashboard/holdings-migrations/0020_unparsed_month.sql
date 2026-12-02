-- A month a parse run read but parsed nothing from, by the version of its
-- report and of the parser (src/server/holdings/parse-steps.ts): `rejected`,
-- a parse failure the parser met, or `empty`, a KSEI empty holdings report.
-- Every parse run's reconcile leaves the month out while its newest version
-- and the parser's are the ones here (src/server/holdings/months-to-parse.ts).
-- One row per month of a kind; the next read of the month replaces it.
-- Issue apinrdw/kumora#892, its ADRs 0164 and 0165.
CREATE TABLE unparsed_month (
  -- The kind's month record table, as ksei_month.
  month_table TEXT NOT NULL,
  -- The month's date, in the kind's date column.
  date TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  parser_version INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('rejected', 'empty')),
  -- Why the parser rejected it; NULL when empty.
  message TEXT,
  -- The parse run that read it.
  run TEXT NOT NULL,
  -- An ISO instant.
  read_at TEXT NOT NULL,
  PRIMARY KEY (month_table, date)
) WITHOUT ROWID;
