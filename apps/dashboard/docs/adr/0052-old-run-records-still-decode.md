# Old run records still decode

Run records outlive the schemas that wrote them, and a record that no longer decodes is passed over or fails its read, so a change to a run's result keeps the records written before it readable: a field dropped from new records stays, optional, and a field added gets a decoding default.

The archive run used to parse classification reports too, and the run records written then hold those parse fields. A run no longer parses, so no new record has them and the admin page's archive run row doesn't show them, but the fields stay optional in the schema so the old records still decode. A run opened in the day log shows its whole record, so it shows the fields of a record that has them.

A KSEI archive run's `deep`, a Deep backfill's finds, came after the first KSEI records, which lack it. It decodes as null there, as for a run that isn't a Deep backfill, so those records still read.

A Deep backfill used to fetch a list of filenames the Wayback Machine had captured before it probed, and recorded those it stored as `foundFromSeed`. The list was deleted in December 2026: of its names in the archive's months, a run guesses some and KSEI lists the rest. No new record has the field. It stays optional, and an opened run shows it when its record has it.

A disclosure run's `fieldsFilled` came after the first disclosure records, with the run's `fields` step. It decodes as 0 there, which is how many they filled.

The recent runs read cuts each record to its summary fields in ArchiveDb, and leaves out a field the record lacks rather than writing it as null, so a summary field added later, as a disclosure run's `revisionsAdded` was, still meets its decoding default there.

Sites:

- `apps/dashboard/src/components/admin/ksei/run-detail.tsx`
- `apps/dashboard/src/server/archive/run-rows.ts`
- `apps/dashboard/src/server/disclosures/run-result.ts`
- `apps/dashboard/src/server/ksei/run-result.ts`
- `apps/dashboard/src/server/shareholding/run-result.ts`

Source: apinrdw/kumora#402, apinrdw/kumora#846, apinrdw/kumora#1144, apinrdw/kumora#1304
