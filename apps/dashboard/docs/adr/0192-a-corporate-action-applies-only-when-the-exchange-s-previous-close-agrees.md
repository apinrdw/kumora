# A corporate action applies only when the exchange's previous close agrees

Stockbit's terms for a split, reverse split or rights issue can be wrong, and an applied action bends every Broker inventory range before its ex-date. IDX sets a code's previous close on the ex-date from the action's terms: the cum close times the action's adjustment factor, rounded to a tick. So each parsed action is checked against the Day close store before it applies: its factor from Stockbit's terms must put the cum close (the code's last Day close before the ex-date) within one tick of the exchange's previous close on the ex-date, the tick of that previous close, since IDX may round either way. A code that didn't trade on its ex-date carries that previous close to its next trade, so the first Day close on or after the ex-date gives it. An agreeing action is `applied` with the factor from its terms, not the rounded close ratio. One that disagrees, that has no cum close, or whose ex-date was never sealed though a later day was (every day before the Day close store began) is `held` and applies nothing until an admin settles it. One whose ex-date comes after the newest sealed day, or whose code hasn't traded since, is `waiting`; each seal checks the waiting ones again. The check reads DayCloseDb and writes ArchiveDb, two D1s, so it joins them in code, never in SQL. The Day close store began long after the earliest built day of broker totals, so for a cum date or ex-date it lacks, the nightly Production cron reads IDX's own day summary of that date (GetStockSummary: the cum date's close, the ex-date's previous close), keeps it whole in ArchiveDb's `idx_day_summary` (`archive-migrations/0019_idx_day_summary.sql`), never read again, and runs the same check on every unresolved held action; the ingest path never calls IDX, so a backfill of hundreds of actions never stalls a trading day's socket. Undoing this means trusting Stockbit's terms outright, or another source for the exchange's reference prices, and re-checking every stored status.

Sites:

- `apps/dashboard/src/server/corporate-actions/closes.ts`
- `apps/dashboard/src/server/corporate-actions/idx-check.ts`
- `apps/dashboard/src/server/corporate-actions/parse.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#1113, apinrdw/kumora#1116, apinrdw/kumora#1118
