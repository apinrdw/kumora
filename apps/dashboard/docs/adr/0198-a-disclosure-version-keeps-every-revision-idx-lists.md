---
Status: accepted
---

# A disclosure version keeps every revision IDX lists

ADR 0137 had a disclosure version never versioned: one IDX lists again is passed over, and keeps the reply first stored. IDX does re-list disclosures. In Production over 17–23 December 2026, 37 of about 1,050 disclosures lacked a file IDX listed for them by then: 36 `Peng-…` exchange announcements that IDX lists again overnight with every attachment under a new path (byte for byte the same file, the old path still served, some listing old and new paths side by side), one (`957/IPIM-RD`) with a new main PDF, and a title that gained `(A)`. So this part of 0137 is superseded: a version keeps every **revision** IDX lists, and its never-overwrite and `putIfAbsent` rules stay.

**What makes one.** A revision's digest is a SHA-256 of its listed title (`JudulPengumuman` trimmed, empty when absent) and its attachments' paths, sorted and each once, the same for both languages. Nothing else counts, IDX's `CreatedDate` included, so a re-list that changes only that makes none. A `list:` step looks up each listed version in the index by key, whatever its listing day, as IDX lists some under a day other than their key's (ADR 0136), and compares digests: a listing whose digest is the current revision's or any earlier one's of that version makes none, since IDX may list one key differently under two days and a run that lists both would otherwise revise it back and forth on every run. No extra IDX request, and no bucket read but one per version stored before revisions, whose digest and paths are read once from its stored reply and written to its row before the comparison, so a reply that matches makes no revision.

**Where it is kept.** `disclosure_version` stays the current revision, so every reader of it (category, title search, the list, parse candidates, counts) reads the current one unchanged; it gains `revision`, `digest` and `paths`. `disclosure_revision` keeps each superseded revision as its row was, its digest included (`archive-migrations/0035_disclosure_revision.sql`). In the bucket, revision 1 keeps the version's own object (`<language>.json`); revision n ≥ 2 has its own, `<language>.r<n>.json`, put only while absent, so nothing stored is overwritten. A new revision is indexed in one batch, each statement holding only while the index's current revision is the one before it: the old row copied to `disclosure_revision`, its attachments the index lacks indexed as waiting (reopening a complete day as ADR 0136 does), and the row moved to the new revision with its fields. A retry finds its object and indexes what it wrote; once indexed, the digests match. A changed Indonesian revision's category is left to the `categories` step, as one decided under older rules is, so the rules decide it from the new title. A superseded revision's waiting attachments keep waiting under the usual rules (ADRs 0139, 0183, 0187). An attachment is a current revision's unless a superseded revision lists it and no current revision whose paths are read does: a version whose paths aren't read yet vouches for none. The main attachment is the one the current Indonesian revision lists as main, so indexing an Indonesian revision leaves no attachment it doesn't list main.

**Reading again.** A register report or ownership change is read again only when its current revision's main file is a different stored file than the one last read. A stored file is its blob, `blobs/<SHA-256>` (ADR 0187), so ArchiveDb's candidate carries its main file's SHA-256 from its object key (none for a whole copy stored before pointers), and HoldingsDb's `register_report_read` and `ownership_change_read` record the SHA-256 of the main file a read read (`file_sha256`, `holdings-migrations/0022_read_file.sql`), taken from its candidate's object key as the candidate's own is, never from the bytes, so the two always compare like with like. A parse run plans a candidate as unread when its read's `file_sha256` and its own are both known and differ: a re-list that only renames paths over the same bytes names the same blob and reads nothing again, and a main file not yet stored isn't a candidate yet. A read recorded before this change has no `file_sha256`; it counts as stale only when its version's current Indonesian revision is 2 or later and that revision's main file is a known blob, so a disclosure revised after this change is read once more and one never revised is never read again for it. A failed read records its file too and keeps the earlier rows. Comparing in one database was the alternative, but ArchiveDb and HoldingsDb are apart, and the parse runs already plan by comparing a page of candidates with a page of reads.

**Older days, once.** Runs from this change on record each day they list as checked for revisions (`disclosure_day.revisions_checked_at`). With budget left after the backfill, a run lists up to `MAX_RECHECK_DAYS` complete days from 2026-04-01 to before the recent days that no run has checked, newest first, and records each checked; a day before 2026-04-01 is never listed again for this. What that listing skips was counted when the day was first listed, so it neither counts again nor makes the run partial.

Considered: a revision per listing whatever changed (every overnight re-list stamps a new `CreatedDate`); a version keyed by revision (every reader of `disclosure_version` would pick the newest); a stored reply read per held version on each listing (~2,800 bucket reads a run for the recent days alone).

Sites:

- `apps/dashboard/src/server/disclosures/archive-run.ts`
- `apps/dashboard/src/server/disclosures/attachment-file.ts`
- `apps/dashboard/src/server/disclosures/disclosure-index.ts`
- `apps/dashboard/src/server/disclosures/disclosure-list.ts`
- `apps/dashboard/src/server/disclosures/key.ts`
- `apps/dashboard/src/server/disclosures/listing.ts`
- `apps/dashboard/src/server/holdings/read-at-version.ts`
- `apps/dashboard/src/server/ownership-changes/parse-run.ts`
- `apps/dashboard/src/server/register-reports/parse-run.ts`

Source: apinrdw/kumora#1144
