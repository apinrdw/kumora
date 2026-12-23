-- A Workers AI answer that refused: it costs as any answer does, against the
-- day's cap and in its run's cost, but it isn't Workers AI answering, so the
-- refusal alarm's last answer leaves it out (spec apinrdw/kumora#1099). Rows
-- from before it hold 0: each was an answer.
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
ALTER TABLE ai_spend ADD COLUMN refused INTEGER NOT NULL DEFAULT 0;
