-- Bonus shares and stock dividends as corporate actions (apinrdw/kumora#1375).
-- Both tables name their lists and kinds in a CHECK, which SQLite can't
-- change, so each is rebuilt with every row it holds.

-- The replies, each under the id its corporate actions name. Dropping a table
-- fires no trigger, so the two that refuse a change are made again after.
CREATE TABLE corporate_action_reply_rebuilt (
  id INTEGER PRIMARY KEY,
  -- Stockbit's route: /corpaction/<type>. `bonus` lists stock dividends too.
  type TEXT NOT NULL CHECK (type IN ('stocksplit', 'reversesplit', 'rightissue', 'bonus')),
  year INTEGER,
  received_at TEXT NOT NULL,
  body TEXT NOT NULL
);

INSERT INTO corporate_action_reply_rebuilt (id, type, year, received_at, body)
SELECT id, type, year, received_at, body FROM corporate_action_reply;

DROP TABLE corporate_action_reply;

ALTER TABLE corporate_action_reply_rebuilt RENAME TO corporate_action_reply;

CREATE INDEX corporate_action_reply_by_type ON corporate_action_reply (type, received_at);

CREATE TRIGGER corporate_action_reply_kept_unchanged
BEFORE UPDATE ON corporate_action_reply
BEGIN
  SELECT RAISE(ABORT, 'a kept corporate-action reply is never changed');
END;

CREATE TRIGGER corporate_action_reply_kept_for_good
BEFORE DELETE ON corporate_action_reply
BEGIN
  SELECT RAISE(ABORT, 'a kept corporate-action reply is never removed');
END;

-- The actions, with the day bonus shares are paid out. The columns are as
-- 0016, 0017, 0018 and 0020 describe them.
CREATE TABLE corporate_action_rebuilt (
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('split', 'reverse_split', 'rights_issue', 'bonus')),
  ex_date TEXT NOT NULL,
  -- For bonus shares, the new ones that come on top of the old: 100 and 30
  -- leave 130.
  old_shares INTEGER NOT NULL CHECK (old_shares > 0),
  new_shares INTEGER NOT NULL CHECK (new_shares > 0),
  exercise_price INTEGER CHECK ((kind = 'rights_issue') = (exercise_price IS NOT NULL)),
  -- YYYY-MM-DD: the first day KSEI's lists count bonus shares; theirs alone.
  paid_on TEXT CHECK ((kind = 'bonus') = (paid_on IS NOT NULL)),
  status TEXT NOT NULL,
  factor REAL CHECK (status <> 'applied' OR (factor IS NOT NULL AND factor > 0)),
  factor_basis TEXT CHECK (factor_basis IN ('terms', 'close')),
  source TEXT NOT NULL,
  resolved_by TEXT,
  stockbit_id TEXT,
  confirmed_at TEXT,
  confirmed_id INTEGER,
  PRIMARY KEY (code, kind, ex_date)
) WITHOUT ROWID;

INSERT INTO corporate_action_rebuilt
  (code, kind, ex_date, old_shares, new_shares, exercise_price, status, factor,
   factor_basis, source, resolved_by, stockbit_id, confirmed_at, confirmed_id)
SELECT code, kind, ex_date, old_shares, new_shares, exercise_price, status, factor,
   factor_basis, source, resolved_by, stockbit_id, confirmed_at, confirmed_id
FROM corporate_action;

DROP TABLE corporate_action;

ALTER TABLE corporate_action_rebuilt RENAME TO corporate_action;

CREATE UNIQUE INDEX corporate_action_one_per_stockbit_id ON corporate_action (kind, stockbit_id);
