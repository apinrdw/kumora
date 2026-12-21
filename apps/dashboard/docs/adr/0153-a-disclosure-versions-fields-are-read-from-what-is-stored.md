# A disclosure version's fields are read from what is stored, and fail no run

The disclosure index carries each Indonesian version's stock code, title and IDX form id, and whether each attachment it lists is its main one (`archive-migrations/0010_disclosure_fields.sql`), so a reader finds the register reports without opening the bucket. The English version says nothing: its titles are translations, and its `IsAttachment` is its own. A title's range finds a register report and its corrections, which IDX titles `Laporan Bulanan Registrasi Pemegang Efek` and the same with ` (KOREKSI)` (1,132 listed for November 2026, seen 2026-12-01); form id doesn't, for that list spreads them over `10000` and `11000`.

A report filed under another title is found by a list of title words (`MAY_BE_REGISTER_REPORT`), and the file's own heading decides. The list is the bounded way: reading every main attachment IDX lists, ~12,000 a month, to look for a heading would cost each run more than the ~5 such reports a month are worth, so a report under a title with none of the words is not read. One under such a title that can't be read is passed over, unless a run parsed it before: then it keeps its rows and is a failure.

A run writes the fields as it stores a version, whatever its day. A version stored before the fields existed is filled by the `fields` step every run starts with: at most FIELDS_PER_RUN (`archive-run.ts`), the newest day first, back to IDX's first disclosure day, read from the bucket's reply and never from IDX (ADR 0137). It picks versions by the fields they lack, so it needs no cursor, and takes up one that a run under way across the deploy indexed without them. It comes before the listing, so a run IDX fails still fills. It first reached back to 1 April 2026 alone, the first day of the first period whose register reports hold the ultimate-beneficial-owner table; it reaches every day since #1101, so every disclosure can be categorized from the index (#1099). Runs that store older days write their fields as they store them, so on 2026-12-21 only the 23,310 Indonesian versions of 3 July to 19 October 2023 lacked fields: at FIELDS_PER_RUN a run and a run each 15 minutes, about a day, each one bucket read; the register-report parse run still reads no report published before that first day. A separate script or Workflow was the alternative; the run is already on a schedule, claimed one at a time, and has both stores.

Fields that can't be read (a reply that lacks one, or has one of another shape or over its length cap, and a version that is missing or isn't JSON) leave the version stored with `fields = 'unreadable'` and why, all of them null, and its attachments' `is_main` null. It is neither a skipped entry (ADR 0140) nor a reason to end partial, and no run reads it again. Retrying was the alternative, but a stored reply never changes, so only code that reads more could fill it, with a migration that clears `fields`. A code or form id IDX leaves blank is read as none. A store that fails leaves the version for the next run.

Sites:

- `apps/dashboard/src/server/disclosures/archive-run.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/listing.ts`
- `apps/dashboard/src/server/register-reports/parse-run.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#846, apinrdw/kumora#1101
