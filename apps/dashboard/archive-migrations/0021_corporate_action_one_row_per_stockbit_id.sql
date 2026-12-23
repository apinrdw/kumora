-- At most one corporate_action row carries a Stockbit id (spec
-- apinrdw/kumora#1113): two replies that gave one action different
-- ex-dates, parsed at once, each left a row, and both adjusted the read.
-- The parse now decides inside its batch
-- (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md),
-- and this index refuses a second row whatever writes it.
--
-- Of the rows that share an id already, the one the newest reply confirmed
-- stays.
DELETE FROM corporate_action
WHERE stockbit_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM corporate_action AS other
  WHERE other.kind = corporate_action.kind
    AND other.stockbit_id = corporate_action.stockbit_id
    AND (coalesce(other.confirmed_at, ''), coalesce(other.confirmed_id, 0),
         other.ex_date, other.code)
      > (coalesce(corporate_action.confirmed_at, ''),
         coalesce(corporate_action.confirmed_id, 0),
         corporate_action.ex_date, corporate_action.code));

DROP INDEX corporate_action_by_stockbit_id;

-- A row seeded by hand has no id, and NULLs never collide.
CREATE UNIQUE INDEX corporate_action_one_per_stockbit_id ON corporate_action (kind, stockbit_id);
