-- The dates IDX's day summary gave nothing to keep for (issue
-- apinrdw/kumora#1118, the second review of spec apinrdw/kumora#1113): an
-- empty summary, an error or a timeout. The corporate-action check asks for
-- such a date again only from `next_read` on, a wait that doubles with each
-- miss in a row, so more of them than a run reads can't take every run's
-- reads from the dates IDX has. A date's row goes when its summary is kept
-- in idx_day_summary.
-- (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
CREATE TABLE idx_day_summary_miss (
  -- The WIB date asked for, YYYY-MM-DD.
  day TEXT PRIMARY KEY,
  -- How many reads in a row gave nothing to keep.
  misses INTEGER NOT NULL CHECK (misses > 0),
  -- The first WIB date a run asks IDX for it again, YYYY-MM-DD.
  next_read TEXT NOT NULL
) WITHOUT ROWID;
