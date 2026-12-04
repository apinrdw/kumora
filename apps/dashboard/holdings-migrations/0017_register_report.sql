-- Beneficial owners companies report in their monthly register reports,
-- parsed from the disclosure archive's PDFs by the register-report parse run
-- (src/server/register-reports/parse-run.ts). Kept per report, not per month,
-- so an as-of day can pick the version published by then; a report is
-- replaced whole. No address of a report reaches these tables. Spec
-- apinrdw/kumora#835, "Storage".

CREATE TABLE register_report (
  -- The disclosure it was published as (src/server/disclosures/key.ts).
  disclosure_key TEXT NOT NULL PRIMARY KEY,
  stock_code TEXT NOT NULL,
  -- The month it reports, YYYY-MM.
  period TEXT NOT NULL,
  -- The WIB date it was published on, and the ISO instant.
  day TEXT NOT NULL,
  published_at TEXT NOT NULL,
  -- The PDF's path on IDX's site.
  path TEXT NOT NULL,
  -- The PDF's SHA-256.
  sha256 TEXT NOT NULL,
  parser_version INTEGER NOT NULL,
  -- An ISO instant.
  parsed_at TEXT NOT NULL
);

-- A stock's reports, the newest period's last published first.
CREATE INDEX register_report_by_stock
ON register_report (stock_code, period, published_at);

-- One row per row of a report's beneficial-owner table; an empty table has
-- none.
CREATE TABLE register_report_owner (
  disclosure_key TEXT NOT NULL,
  -- The table's `Nomor`, 1 to N.
  number INTEGER NOT NULL,
  -- As printed, in one line.
  name TEXT NOT NULL,
  -- The name's holder key (src/server/holdings/holder-key.ts).
  holder_key TEXT NOT NULL,
  -- 1 when it holds the stock directly.
  direct INTEGER NOT NULL CHECK (direct IN (0, 1)),
  -- The holder it holds through, as printed, which may cut the name short.
  route TEXT,
  -- As printed, and × 1000: the route holder's when it isn't direct. NULL
  -- when what is printed isn't a number between 0 and 100.
  percentage TEXT NOT NULL,
  percentage_thousandths INTEGER
    CHECK (percentage_thousandths BETWEEN 0 AND 100000),
  -- 1 when the name reads as one person's
  -- (src/server/holdings/names-one-person.ts).
  one_person INTEGER NOT NULL CHECK (one_person IN (0, 1)),
  PRIMARY KEY (disclosure_key, number)
) WITHOUT ROWID;

-- A name's rows across stocks, for a holder focus and search.
CREATE INDEX register_report_owner_by_holder
ON register_report_owner (holder_key, disclosure_key);

-- What the last read of each candidate found, by which parser version. A
-- stored disclosure's bytes never change, so a run reads one again only under
-- a new parser version.
CREATE TABLE register_report_read (
  disclosure_key TEXT NOT NULL PRIMARY KEY,
  -- The WIB date it was published on.
  day TEXT NOT NULL,
  -- NULL when IDX names none.
  stock_code TEXT,
  -- `parsed` into register_report; `early`, of a period before April 2026,
  -- which has no such table; `other`, filed under another title and not a
  -- register report; `failed`, which keeps the report's earlier rows.
  outcome TEXT NOT NULL
    CHECK (outcome IN ('parsed', 'early', 'other', 'failed')),
  -- YYYY-MM; NULL when the read ended before finding it.
  period TEXT,
  -- Why a failed read failed.
  message TEXT,
  parser_version INTEGER NOT NULL,
  -- An ISO instant.
  read_at TEXT NOT NULL
);

-- A run compares a month of candidates with a month of reads.
CREATE INDEX register_report_read_by_day
ON register_report_read (day, parser_version);
