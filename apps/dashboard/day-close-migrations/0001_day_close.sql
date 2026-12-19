-- Day close: each stock code's figures as one trading day sealed them,
-- written by the day's trading-day object at its seal
-- (src/server/market-live/trading-day.ts) and kept for good; Market Summary
-- reads it (src/server/day-close/db.ts). Spec apinrdw/kumora#1045.
-- Decision: kept at the seal in a D1 of its own; see
-- apps/dashboard/docs/adr/0184-a-day-close-is-kept-at-the-seal-in-a-d1-of-its-own.md

-- One traded stock code's day. `previous_close` is the exchange's, as the
-- code's last liveprice frame carried it, NULL when none did. Value is in
-- rupiah and volume in lots, over every board; `regular_value` is the
-- regular board's value alone.
CREATE TABLE day_close (
  day TEXT NOT NULL,
  code TEXT NOT NULL,
  last REAL NOT NULL,
  previous_close REAL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  value REAL NOT NULL,
  volume REAL NOT NULL,
  frequency REAL NOT NULL,
  regular_value REAL NOT NULL,
  PRIMARY KEY (day, code)
) WITHOUT ROWID;

-- A day whose Day close is whole, written in the same batch as its rows,
-- with IHSG's close that day: the day index's row carries none, as an
-- index's frames carry no previous close.
CREATE TABLE closed_days (
  day TEXT PRIMARY KEY,
  ihsg_close REAL
) WITHOUT ROWID;
