-- What each answer xAI gave the ownership-change parse run cost, one row an
-- answer, retries and failed reads included: what the day's spend cap counts
-- (ticket apinrdw/kumora#1105, spec #1099).
-- Decision: ownership changes are read by Grok and checked by rules
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)
CREATE TABLE xai_spend (
  -- The WIB date it was spent on, and the ISO instant.
  day TEXT NOT NULL,
  spent_at TEXT NOT NULL,
  -- The disclosure read, and the attachment's path.
  disclosure_key TEXT NOT NULL,
  path TEXT NOT NULL,
  -- The model and prompt version, as grok-4.3/1.
  parser_version TEXT NOT NULL,
  -- xAI's usage.cost_in_usd_ticks: 1e-10 USD each.
  cost_ticks INTEGER NOT NULL
);

CREATE INDEX xai_spend_by_day ON xai_spend (day);
