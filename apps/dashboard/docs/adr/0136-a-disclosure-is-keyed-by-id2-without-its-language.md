# A disclosure is keyed by Id2 without its language

IDX lists each disclosure once per language, and its `Id2` is the publish time, a dash, the disclosure's number, then `_id-id` or `_en-us`, as `20261124230949-02894/FMS/OPS-BTIM/XI/26_id-id`. `NoPengumuman` alone repeats across different disclosures, so it can't name one. The disclosure archive keys a disclosure by `Id2` with the language suffix dropped: both versions sit under one key in the bucket (`disclosures/<key>/id.json`, `en.json`, `files/<path>`, the key URI-encoded since it holds slashes), and ArchiveDb's `disclosure_version` and `disclosure_attachment` rows carry it (`archive-migrations/0005_disclosure_index.sql`). A file both versions list is one `disclosure_attachment` row, so it is stored once. The key's first eight digits are its disclosure day in WIB, a day the calendar has, and the next six its time of day, an hour up to 23 and a minute and a second up to 59. `DisclosureKey` checks both, so the publish time read from a key is always a real one: an `Id2` naming a day the calendar lacks, as 30 February, or an impossible time of day, as 25:00:00, has no key. Changing the key means moving every stored object and index row.

That day is the Id2's, which is not always the day whose listing holds the disclosure. IDX lists `20260407173907-01/CS/ITMA/IV/2026` under 3 April 2026 alone (`TglPengumuman` 2026-04-03T00:04:36), so a run listing 3 April indexes its attachments under 7 April, which may be complete by then. Indexing an attachment that waits on a complete day makes that day incomplete again, after the attachment rows and before the version rows, so a retry that indexes the version again reopens the day too, and a run's backfill takes the day up and records it complete once none of its attachments waits (ADR 0142). `archive-migrations/0014_disclosure_day_reopen_waiting.sql` reopened the one day this left behind (apinrdw/kumora#1090). Filing a version under the day whose listing held it was the alternative: rows already indexed couldn't follow, since no run recorded that day, and a disclosure IDX lists under two days would have two.

Sites:

- `apps/dashboard/src/server/disclosures/key.ts`
- `apps/dashboard/src/server/disclosures/disclosure-day.ts`
- `apps/dashboard/src/server/disclosures/days-range.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-list.ts`

Source: apinrdw/kumora#715, apinrdw/kumora#716, apinrdw/kumora#1090
