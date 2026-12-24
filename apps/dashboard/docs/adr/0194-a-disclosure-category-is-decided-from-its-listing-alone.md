# A disclosure category is decided from its listing alone

Every disclosure gets exactly one disclosure category from the dashboard's own fixed list, or Uncategorized, so an admin can choose which categories to parse. The category is decided by rules over the Indonesian version's title, never from its files: IDX's form id alone can't be the category, since it marks the issuer's kind of security and spreads register reports over `10000` and `11000` (ADR 0153), so no rule reads it, and opening the files to decide would mean reading every main attachment, ~12,000 a month, plus the ~269k stored since July 2023. The rules are the list the owner approved from what IDX publishes (`docs/research/idx-disclosure-categories`): first match wins over the lowercased title with its correction markers stripped, so a correction is categorized as what it corrects. An English-only disclosure is Uncategorized until its Indonesian version is stored, and so is one whose title can't be read.

The rules carry a version (`CATEGORY_RULES`). A disclosure run decides a version's category as it stores it or fills its fields, and its `categories` step decides again up to `CATEGORIES_PER_RUN` versions decided under older rules, so a rules change reaches the whole history within about a day of runs. The disclosure status is waiting until none is left on old rules. A version whose fields aren't read yet is the fields backfill's (ADR 0153), which reaches every stored disclosure, read back from the bucket (ADR 0137), so categorizing is a pass over the index alone. The category and its rules version sit on the Indonesian version's row, and `archive-migrations/0024_disclosure_category.sql` keeps each category's count in a table its triggers update as versions are added and decided, so the admin page reads a row a category instead of every disclosure.

Amended by apinrdw/kumora#1134: `archive-migrations/0032_not_categorized_yet_count.sql` counts a disclosure whose Indonesian version is stored with no category decided yet under a key of its own, `not-categorized-yet` (**Not categorized yet**), apart from `uncategorized`, which keeps those decided as no category and the English-only ones; it rewrites the triggers that read an Indonesian version's category and recounts once.

The few disclosures filed under the wrong title, such as the ~5 register reports a month titled otherwise, keep the category their listing gives. A category's rules may name possible titles in other categories, and its parser reads those too and keeps one only when the file proves it, as `MAY_BE_REGISTER_REPORT` does (ADR 0153). Letting a parser re-categorize what it proves was the alternative; it makes the category depend on which parsers are on, so turning one off would change other categories' counts.

Sites:

- `apps/dashboard/src/server/disclosures/archive-run.ts`
- `apps/dashboard/src/server/disclosures/disclosure-category.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-status.ts`

Source: apinrdw/kumora#1099, apinrdw/kumora#1100, apinrdw/kumora#1103, apinrdw/kumora#1134
