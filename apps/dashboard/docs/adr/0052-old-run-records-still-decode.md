# Old run records still decode

Run records outlive the schemas that wrote them, and a record that no longer decodes is passed over or fails its read, so a change to a run's result keeps the records written before it readable: a field dropped from new records stays, optional, and a field added gets a decoding default.

The archive run used to parse classification reports too, and the run records written then hold those parse fields. A run no longer parses, so no new record has them and the admin page's archive run row doesn't show them, but the fields stay optional in the schema so the old records still decode. A run opened in the day log shows its whole record, so it shows the fields of a record that has them.

A KSEI archive run's `deep`, a Deep backfill's finds, came after the first KSEI records, which lack it. It decodes as null there, as for a run that isn't a Deep backfill, so those records still read.

A disclosure run's `fieldsFilled` came after the first disclosure records, with the run's `fields` step. It decodes as 0 there, which is how many they filled.

Sites:

- `apps/dashboard/src/server/disclosures/run-result.ts`
- `apps/dashboard/src/server/ksei/run-result.ts`
- `apps/dashboard/src/server/shareholding/run-result.ts`

Source: apinrdw/kumora#402, apinrdw/kumora#846
