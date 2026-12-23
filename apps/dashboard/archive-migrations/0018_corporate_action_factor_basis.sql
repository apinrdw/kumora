-- Which factor an applied corporate action carries (spec apinrdw/kumora#1113,
-- issue apinrdw/kumora#1117): 'terms', computed from Stockbit's terms, as
-- the parse writes for each action it applies, or 'close', the Day close's
-- previous close on or after the ex-date over the cum close, which an admin
-- picks for a held one. A dismissed action keeps its factor and basis, so
-- restoring it applies the same factor again. NULL while no factor is set.
ALTER TABLE corporate_action ADD COLUMN factor_basis TEXT CHECK (factor_basis IN ('terms', 'close'));
