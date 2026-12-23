-- Each parsed corporate action keeps Stockbit's own id for it
-- (`stocksplit_id` or `rightissue_id`), so a reply that corrects its ex-date
-- replaces the row at the old ex-date instead of leaving it beside the new
-- one (issue apinrdw/kumora#1116). NULL for a row seeded by hand.
-- `source` names the kept corporate_action_reply the row's terms were parsed
-- from by its `id`, written as decimal text: the parse writes the first reply
-- that gave these terms, and keeps it while later replies repeat them.
-- Decision: a forward migration, not an edit of 0016: a Preview may have
-- applied 0016, and Alchemy refuses edited applied migrations.
ALTER TABLE corporate_action ADD COLUMN stockbit_id TEXT;

CREATE INDEX corporate_action_by_stockbit_id ON corporate_action (kind, stockbit_id);
