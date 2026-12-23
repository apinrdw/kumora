-- Corporate actions (spec apinrdw/kumora#1113): one row per split, reverse
-- split or rights issue of a stock code on an ex-date, parsed from a kept
-- Stockbit reply. Every read of the Broker inventory chart multiplies the
-- days before an applied one's ex-date by its factor, and nothing stored is
-- rewritten
-- (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md).
-- It sits in ArchiveDb because nothing can rebuild it, as nothing rebuilds
-- the replies it is parsed from.
CREATE TABLE corporate_action (
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('split', 'reverse_split', 'rights_issue')),
  -- YYYY-MM-DD: the first trading day on the new basis.
  ex_date TEXT NOT NULL,
  -- The ratio, old shares to new: 1 and 5 for a 1:5 split, 3 and 2 for a 3:2
  -- reverse split, 9 and 1 for a 9:1 rights issue.
  old_shares INTEGER NOT NULL CHECK (old_shares > 0),
  new_shares INTEGER NOT NULL CHECK (new_shares > 0),
  -- Rupiah a share; a rights issue's alone.
  exercise_price INTEGER CHECK ((kind = 'rights_issue') = (exercise_price IS NOT NULL)),
  -- applied, held or dismissed. Only an applied action changes a read.
  status TEXT NOT NULL,
  -- What a price before the ex-date is multiplied by; a split's divides lots
  -- too. Set whenever it is applied.
  factor REAL CHECK (status <> 'applied' OR (factor IS NOT NULL AND factor > 0)),
  -- The kept Stockbit reply it was parsed from.
  source TEXT NOT NULL,
  -- The admin who applied, held or dismissed it by hand; none for the parse's
  -- own status.
  resolved_by TEXT,
  PRIMARY KEY (code, kind, ex_date)
) WITHOUT ROWID;
