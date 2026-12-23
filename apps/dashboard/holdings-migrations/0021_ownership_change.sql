-- Ownership changes read by Grok, from the disclosure archive's files, by the
-- ownership-change parse run (src/server/ownership-changes/parse-run.ts).
-- Kept apart from the above-5% holders IDX reports each day: these are what a
-- holder reported. A disclosure's rows are replaced whole. Ticket
-- apinrdw/kumora#1105, spec #1099.
-- Decision: ownership changes are read by Grok and checked by rules
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)

CREATE TABLE ownership_change (
  -- The disclosure it was published as (src/server/disclosures/key.ts).
  disclosure_key TEXT NOT NULL PRIMARY KEY,
  -- As IDX's version names it; NULL when it names none.
  stock_code TEXT,
  -- The WIB date it was published on, and the ISO instant.
  day TEXT NOT NULL,
  published_at TEXT NOT NULL,
  -- The attachment the rows were read from, its path on IDX's site, and the
  -- file's SHA-256.
  path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  -- 0 when any holder's shares or dates don't add up: its rows are kept, as
  -- the filing itself can be wrong.
  adds_up INTEGER NOT NULL CHECK (adds_up IN (0, 1)),
  -- The model and prompt version, as grok-4.3/1.
  parser_version TEXT NOT NULL,
  -- An ISO instant.
  parsed_at TEXT NOT NULL
);

-- A stock's ownership changes, newest first.
CREATE INDEX ownership_change_by_stock
ON ownership_change (stock_code, published_at);

-- One row per holder a disclosure reports.
CREATE TABLE ownership_change_holder (
  disclosure_key TEXT NOT NULL,
  -- 1 to N, in the answer's order.
  number INTEGER NOT NULL,
  -- As the filing names it.
  holder TEXT NOT NULL,
  -- The name's holder key (src/server/holdings/holder-key.ts).
  holder_key TEXT NOT NULL,
  -- 1 when a director or commissioner of the company; NULL when not stated.
  director_or_commissioner INTEGER
    CHECK (director_or_commissioner IN (0, 1)),
  -- NULL wherever the filing doesn't state it.
  shares_before INTEGER,
  shares_after INTEGER,
  -- Percent of the voting rights, as 3.44 for 3,44%.
  percent_before REAL,
  percent_after REAL,
  -- 0 when its shares or dates don't add up.
  adds_up INTEGER NOT NULL CHECK (adds_up IN (0, 1)),
  PRIMARY KEY (disclosure_key, number)
) WITHOUT ROWID;

-- A name's ownership changes across stocks.
CREATE INDEX ownership_change_holder_by_holder
ON ownership_change_holder (holder_key, disclosure_key);

-- One row per transaction of a holder.
CREATE TABLE ownership_change_transaction (
  disclosure_key TEXT NOT NULL,
  holder_number INTEGER NOT NULL,
  -- 1 to N within the holder, in the answer's order.
  number INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('buy', 'sell', 'other')),
  -- NULL wherever the filing doesn't state it.
  ownership TEXT CHECK (ownership IN ('direct', 'indirect')),
  shares INTEGER,
  -- Rupiah a share.
  price REAL,
  -- YYYY-MM-DD.
  date TEXT,
  purpose TEXT,
  PRIMARY KEY (disclosure_key, holder_number, number)
) WITHOUT ROWID;

-- What the last read of each ownership change found, by which parser
-- version. A disclosure xAI couldn't be reached for has no read, so the next
-- run reads it.
CREATE TABLE ownership_change_read (
  disclosure_key TEXT NOT NULL PRIMARY KEY,
  -- The WIB date it was published on.
  day TEXT NOT NULL,
  -- NULL when IDX names none.
  stock_code TEXT,
  -- `parsed` into ownership_change; `failed`, when no answer was the
  -- schema's or no file held any figures, which keeps the earlier rows.
  outcome TEXT NOT NULL CHECK (outcome IN ('parsed', 'failed')),
  -- Why a failed read failed.
  message TEXT,
  parser_version TEXT NOT NULL,
  -- What the read's xAI calls cost, in xAI's ticks of 1e-10 USD.
  cost_ticks INTEGER NOT NULL,
  -- An ISO instant.
  read_at TEXT NOT NULL
);

-- A run compares a month of candidates with a month of reads; the coverage
-- counts the reads of a parser version.
CREATE INDEX ownership_change_read_by_version
ON ownership_change_read (parser_version, outcome);
