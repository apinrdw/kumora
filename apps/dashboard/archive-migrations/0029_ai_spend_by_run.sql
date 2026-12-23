-- A parse run's Workers AI answers, found by their run: the run's cost, and
-- each read's, are what its rows in ai_spend cost, so a retried read step's
-- answers and those of a change left waiting count too (spec
-- apinrdw/kumora#1099).
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
CREATE INDEX ai_spend_by_run ON ai_spend (run_id, disclosure_key);
