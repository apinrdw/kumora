-- IDX's day summary (GetStockSummary on www.idx.id) for each date a
-- corporate action's check read it (issue apinrdw/kumora#1118): the
-- exchange's close and previous close of every code, for a cum date or
-- ex-date the Day close store lacks. A date is read once and reused; a kept
-- summary is never changed or removed, which the triggers below refuse.
CREATE TABLE idx_day_summary (
  -- The WIB date asked for, YYYY-MM-DD.
  day TEXT PRIMARY KEY,
  -- An ISO instant: when the Worker received it.
  received_at TEXT NOT NULL,
  -- The raw response body.
  body TEXT NOT NULL
);

CREATE TRIGGER idx_day_summary_kept_unchanged
BEFORE UPDATE ON idx_day_summary
BEGIN
  SELECT RAISE(ABORT, 'a kept IDX day summary is never changed');
END;

CREATE TRIGGER idx_day_summary_kept_for_good
BEFORE DELETE ON idx_day_summary
BEGIN
  SELECT RAISE(ABORT, 'a kept IDX day summary is never removed');
END;
