# A KSEI report is late only once its kind's list was read past its deadline

The KSEI archive page marks a report of the KSEI listing range that the archive lacks as late after its deadline, 10:00 WIB on the seventh of the next month (apinrdw/kumora#836). KSEI uploads on the first weekday after a period end; the seventh is the owner's choice, to share the Shareholding archive's monthly rule and leave room for holidays. The time alone proves nothing, so a report is late only once a KSEI archive run that started at or after its deadline read its kind's list. Nothing records what a run saw listed, but a run's record tells which lists it read: a failed run read none, and a partial one those its `listingFailures` don't name. A Deep backfill reads the lists as any run does.

A month is late however old, and the page's day log holds 30 days of runs. Any run past the deadline proves the same, so the newest run that read each kind's list is all the rule needs: one row, cut in ArchiveDb, in the page's one batch. Run rows are never deleted (ADR-0128), so it stands even if no run of the past 30 days read the list. The cutover import brings along each trigger's newest run that read both lists, however old: a trigger has one reader past retention, so a newer run that read one list alone isn't brought along, and that kind is judged by the older run. A Deep backfill older than 30 days is brought along for its finds, not its lists. A stage whose import finished before this rule is not imported again: it holds the 30 days before its cutover, a Deep backfill with finds and every run since, and a kind whose list none of them read has no late report until the next KSEI archive run reads its list, the safe side to err on. While the archive is empty no report is late: the page then asks for its first run alone.

Sites:

- `apps/dashboard/src/server/ksei/coverage.ts`
- `apps/dashboard/src/server/ksei/runs.ts`
- `apps/dashboard/src/server/ksei/schedule.ts`

Source: apinrdw/kumora#845
