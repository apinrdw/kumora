# Each parsed category has a parse run of its own

A disclosure category with a parser is read by a parse run of its own, as the register report is by the register-report parse run: its own schedule, progress, outcome and run log entries, recorded and claimed in ArchiveDb like every run. An admin turns parsing on or off per category on the disclosures page; off, its scheduled run doesn't start and an admin can't start it, and what it read stays. The register report starts on, so nothing changes for it; a category whose parser ships later starts off. One disclosure parse run handing each disclosure to its category's parser was the alternative: it would share one outcome, so one category's failing files would make every category partial, and one category's backlog would hold up the others' new disclosures within one run's budget.

A run picks its candidates by category, decided under the current rules (ADR 0194), plus the possible titles its category names in others (`POSSIBLE_TITLES`), so it never reads a disclosure still on older rules; one of its own category whose file isn't headed as one fails, and a possible title's passes over. The switches sit in ArchiveDb's `parsed_category` (`archive-migrations/0025_parsed_category.sql`), a row only once an admin sets one; without a row, `PARSED_CATEGORIES` in code says how a category starts, so a new parser's category is one line there and no migration. Off, the category's run raises no attention and shows no next run, since none is due. A run in progress when its category is turned off finishes.

Sites:

- `apps/dashboard/src/components/admin/disclosures/categories-card.tsx`
- `apps/dashboard/src/server/admin/ownership-changes.ts`
- `apps/dashboard/src/server/admin/register-reports.ts`
- `apps/dashboard/src/server/admin/start-now.ts`
- `apps/dashboard/src/server/disclosures/category-parse-runs.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-status.ts`
- `apps/dashboard/src/server/disclosures/parsed-categories.ts`
- `apps/dashboard/src/server/disclosures/parsed-rows.ts`
- `apps/dashboard/src/server/ownership-changes/parse-run.ts`
- `apps/dashboard/src/server/ownership-changes/runs.ts`
- `apps/dashboard/src/server/register-reports/parse-run.ts`
- `apps/dashboard/src/server/register-reports/runs.ts`

Source: apinrdw/kumora#1099, apinrdw/kumora#1104, apinrdw/kumora#1105, apinrdw/kumora#1137
