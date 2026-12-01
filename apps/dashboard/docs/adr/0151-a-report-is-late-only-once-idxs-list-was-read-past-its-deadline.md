# A report is late only once IDX's list was read past its deadline

The Shareholding archive page marks an expected report the archive lacks as late after its deadline (GLOSSARY.md, "Late report", which says when each kind's is). The deadlines are the owner's choice (apinrdw/kumora#824): IDX has uploaded late batches, and those should show. The time alone proves nothing, since an archive run that failed read no list and IDX may have published the report since. So a report is late only once an archive run that started at or after its deadline ended complete or partial. A failed run has its own problem on the page.

Such a run must count however old the missing report, and the page reads runs of 30 days. Any run past the deadline proves the same, so the newest complete or partial archive run's start is all the rule needs: one row of the run index, in the page's one batch. Run rows are never deleted, and a stage's cutover import brings along the newest complete or partial archive run of each trigger as its readers past retention (ADR-0128), so it stands even if every run of the past 30 days failed.

Sites:

- `apps/dashboard/src/server/shareholding/expected-reports.ts`
- `apps/dashboard/src/server/shareholding/runs.ts`

Source: apinrdw/kumora#832
