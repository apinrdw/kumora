# The KSEI archive starts at November 2018

On 2026-11-15 the owner chose to keep the KSEI archive from November 2018 onward only, for both kinds. Production then held Statistik Efek 2008-01 to 2013-04 and Kepemilikan Efek 2008-04 to 2013-04 and 2018-01 to 2018-10, then a gap; those earlier reports were deleted once by hand, the one exception, since the code still deletes nothing. KSEI serves files back to 2008, so a Deep backfill covers the months the archive lacks from `FIRST_MONTH` to the month before the KSEI listing range, and the daily runs keep the range itself.

The Deep backfill first stopped at 2023, the last year KSEI's rolling three-year listings had begun to drop, so a month missed since December 2023 was never looked for once it left them. On 2026-12-01 the owner chose to end it at the range instead (apinrdw/kumora#836). Nothing records what a run saw listed, so the range is computed from the calendar (`listing-range.ts`), at the run's start, so a Workflow replay across a month's end keeps its steps.

Deep backfills recorded before December 2026 probed to the end of 2023, and the page still reads them so (`coverage.ts`).

Sites:

- `apps/dashboard/src/server/ksei/coverage.ts`
- `apps/dashboard/src/server/ksei/first-month.ts`
- `apps/dashboard/src/server/ksei/keys.ts`
- `apps/dashboard/src/server/ksei/deep.ts`
- `apps/dashboard/src/server/ksei/listing-range.ts`

Source: apinrdw/kumora#324
