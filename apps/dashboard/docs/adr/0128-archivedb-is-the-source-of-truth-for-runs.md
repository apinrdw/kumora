# ArchiveDb is the source of truth for runs

Each archive's runs lived in its R2 bucket as one JSON record per run and a latest pointer, so the admin pages listed and read R2 across an ocean for every load (apinrdw/kumora#659). Every run of either archive is now a row in ArchiveDb's `run` table (`archive-migrations/0002_runs.sql`), keyed by archive, run kind and id, with the columns its reads filter and sort on and the whole record as JSON. A run's steps rewrite only its row, and a read decodes the record with today's run schemas, so an old record still decodes as ADR 0052 keeps it. A record can be as large as a run's summary step returns, 1 MiB, so a read of many runs cuts each record to the fields it shows in ArchiveDb (`json_object` over `->`, which keeps each field's JSON type, or `json_array_length` for a list whose length is all it shows, as the source's `summaryCounts` names it) and never reads whole records of more than a few runs: 30 days of hourly runs would otherwise hold 720 MiB, past a Worker's 128. For a kind's last runs and its parse coverage, a page reads the last run's record and, only while that record says running, the run before it (`runsBeforeStatement`), so one large record a kind; parts that read the same rows (a kind's last runs and its parse coverage) give the same statement, which the batch sends once (`readPage`). `latestRunWhereRead` (the KSEI page's last Deep backfill) reads `PAGE_ROWS` whole records more. Two records of each trigger a kind, each part its own, held 21.2 MiB of the Shareholding page's 16 MiB (apinrdw/kumora#828); it holds 5.2 MiB now. The run before one in progress has ended, whatever its record says, so a record that still says running there died unrecorded. Undoing this means writing runs back to R2, which has seen none since the cutover.

Nothing writes or reads the R2 records and pointers of the runs before it. They stay in their buckets. An import copied each run kind's into ArchiveDb the first time the kind was read or claimed on a stage, and noted the kind in `run_import`. On 30 December 2026 Production's `run_import` held all 13 kinds. Staging's lacked two, and its archive buckets held no object to import, so the import was deleted (apinrdw/kumora#1310). A stage that begins now has no old records: its kinds show no run until their first starts. A stage last opened before the import, such as an old local one, doesn't show the runs it left in R2.

The import's tables, `run_import`, `run_import_window` and `run_import_reader` (`archive-migrations/0002_runs.sql` and `0004_run_import_scans.sql`), stay in ArchiveDb unused. Dropping them can't be undone by a revert, and a Worker from before the deletion still reads them while a deploy replaces it.

Sites:

- `apps/dashboard/src/server/archive/page-read.ts`
- `apps/dashboard/src/server/archive/run-rows.ts`
- `apps/dashboard/src/server/archive/runs.ts`
- `apps/dashboard/src/server/disclosures/stuck.ts`

Source: apinrdw/kumora#659, apinrdw/kumora#1310
