-- The spend table of 0026 counts Workers AI's answers now, not xAI's: the
-- ownership-change parse run reads the two machine-made forms by rules and
-- asks Workers AI about other layouts (ticket apinrdw/kumora#1130, spec
-- #1099). Its columns stay: cost_ticks is ticks of 1e-10 USD, from the
-- answer's neurons at $0.011 for 1,000, and parser_version names both
-- readers, as rules/1+gpt-oss-120b/1.
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
ALTER TABLE xai_spend RENAME TO ai_spend;

DROP INDEX xai_spend_by_day;

CREATE INDEX ai_spend_by_day ON ai_spend (day);
