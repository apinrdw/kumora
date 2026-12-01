# A profile snapshot is stored on change, without contact fields

IDX's company profile is the only place that lists every company's board, shareholders and subsidiaries in one form, and it carries no date. A weekly run keeps a copy so that a later map has dated history. A list is stored only when its digest differs from its newest stored version's, with the instants it was first and last seen: the only dates it has. Most lists don't change in a week, so a full weekly copy would store the same rows again. The digest ignores the order of the rows, since IDX promises none; names and fields are kept as published, stray whitespace included. A list that goes back to an earlier reading is a new version, never the old one seen again, so no version spans a time it wasn't listed.

Only a fixed set of fields of the four lists, and the listing's code, name, board and date, are decoded. The secretary, phone numbers, emails, addresses, tax numbers, audit committee, auditors and dividends never reach a store, a log or a run's record, and neither does a field IDX adds later. A subsidiary's `Lokasi`, the place it operates in, is kept as part of its row. A failure's message is a fixed text, because a Schema's own would quote the profile.

A list that comes back empty where the newest version has rows leaves that version as it is, and the run reports it: a broken answer must not read as everyone resigning. A company that fails keeps its last copy until the next run.

The snapshots sit in ArchiveDb, not in HoldingsDb. HoldingsDb holds what can be parsed again from an archive; a profile week that is lost can't be read again, and Production's ArchiveDb is the one kept when its stack is destroyed (ADR 0126). The tables are in `archive-migrations/0009_profile_snapshot.sql`.

Sites:

- `apps/dashboard/src/server/profile-snapshots/profile.ts`
- `apps/dashboard/src/server/profile-snapshots/store.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#839
