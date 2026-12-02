# A month's KSEI report is its latest non-empty one

KSEI publishes a Securities holdings file for every trading day, and at least once for a day the exchange was closed: `BalanceposEfek20211231.zip`, from the 31 December 2021 holiday, holds 51 government bonds and no equity. A Deep backfill probe sends HEADs from the month's last day backwards and takes the first file that answers, so it stored that file as December 2021's report. The parse run then rejected the month every day ("The file has no EQUITY rows"), and no probe went back to it, because the month counted as held.

An empty holdings report, a Securities holdings report with no equity in it, is kept like every report but is no month's report. A month's KSEI holdings come from its latest period end that isn't empty, so the stock page gets one column per month. A probe reads each Securities holdings file it finds. On an empty one it stores it and guesses on, earlier in the month. A month whose held Securities holdings reports are all empty counts as not held when a Deep backfill picks its probes, so it is probed again from the day before the earliest. Until a Deep backfill has done that, parse coverage shows the month as **empty** and the KSEI archive status needs attention.

We decided against the alternatives below:

- Accepting the gap would drop a month KSEI does publish.
- Seeding `BalanceposEfek20211230.zip` by hand would fail again on the next holiday stub.
- Having the parse run send a month back to the probe would need a parse run between two backfills, and would make KSEI coverage depend on parsing.
- Skipping holidays with the IDX schedule isn't possible, because `packages/relay` bakes only 2026 on.

Since 2023, KSEI answers 302 on its holidays, so only probed months have met an empty report. A listed one would show as empty all the same.

Sites:

- `apps/dashboard/src/server/holdings/ksei.ts`
- `apps/dashboard/src/server/holdings/parse-steps.ts`
- `apps/dashboard/src/server/holdings/stock-page.ts`
- `apps/dashboard/src/server/ksei/deep.ts`
- `apps/dashboard/src/server/ksei/coverage.ts`
- `apps/dashboard/src/server/ksei/archive-status.ts`

Source: apinrdw/kumora#892
