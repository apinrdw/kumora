-- The newest kept corporate_action_reply that listed a corporate action's
-- terms (spec apinrdw/kumora#1113): when it was received and its `id`. The
-- parse orders a reply against these, so one that arrives late, older than
-- a reply that already listed the row's terms, changes nothing. `source`
-- stays the first reply that gave the terms. NULL for a row seeded by hand,
-- which any reply may replace.
-- (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
ALTER TABLE corporate_action ADD COLUMN confirmed_at TEXT;
ALTER TABLE corporate_action ADD COLUMN confirmed_id INTEGER;

-- Each row parsed before these columns starts from its source reply.
UPDATE corporate_action
SET confirmed_id = (SELECT id FROM corporate_action_reply
      WHERE id = CAST(corporate_action.source AS INTEGER)),
    confirmed_at = (SELECT received_at FROM corporate_action_reply
      WHERE id = CAST(corporate_action.source AS INTEGER));
