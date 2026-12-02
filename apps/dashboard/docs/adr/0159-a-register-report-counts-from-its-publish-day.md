# A register report counts from its publish day

Investor Harbor is drawn as of one trading day, and a register report of a month is published in the next, then corrected by disclosures of their own, for some stocks weeks later (apinrdw/kumora#835). A stock's report as of a day is, of those published on or before it, the newest period's, and of that period the last published. The publish day is the WIB date in the disclosure key. So a past map never shows what wasn't yet public, a correction replaces its month's report from its own publish day on, and a correction of an older month published since replaces nothing newer. One that can't be read replaces nothing: the map says so from its publish day, until a report of its month or a newer one is published, and shows the report before it, or none. Reports are stored per disclosure, not per month, for this (`holdings-migrations/0017_register_report.sql`).

One SQL expression says which report that is, `reportInForce`, for a focus stock, the stocks that report a holder focus or a stock focus's owners, and the search alike (apinrdw/kumora#852): a stock whose newer report no longer names a person doesn't report them, though an earlier one did.

The alternative was to count a report from the end of the month it reports, as the 1% band does with an above-1% report. Its cost here is that of a correction, which would rewrite the days before it. A report that names an owner after a sale is shown until the next one, so the map always says the report's month and publish day.

Sites:

- `apps/dashboard/src/server/holdings/investor-harbor-owners.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-undrawn.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#850, apinrdw/kumora#851, apinrdw/kumora#852
