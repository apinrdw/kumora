-- The ownership changes a parse run left for Workers AI past the day's spend
-- cap, by the WIB day it was reached (ticket apinrdw/kumora#1149). A run
-- plans past those of its own WIB day, so the forms behind them are read on
-- that day's hourly runs, and plans them again the next day. A change's row
-- is replaced whenever it goes over the cap again.
-- Decision: ownership changes are read by rules, other layouts by Workers AI
-- (apps/dashboard/docs/adr/0196-ownership-changes-are-read-by-grok-and-checked-by-rules.md)

CREATE TABLE ownership_change_over_cap (
  -- The disclosure it was published as (src/server/disclosures/key.ts).
  disclosure_key TEXT NOT NULL PRIMARY KEY,
  -- The WIB date whose Workers AI spend had reached the cap.
  day TEXT NOT NULL
) WITHOUT ROWID;
