-- The parse run each Workers AI answer was asked by: a retried read step
-- leaves out only its own run's earlier spend on the disclosure, so every
-- other run and change counts it against the day's cap (spec
-- apinrdw/kumora#1099). Rows from before it hold NULL, counted by every run.
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
ALTER TABLE ai_spend ADD COLUMN run_id TEXT;
