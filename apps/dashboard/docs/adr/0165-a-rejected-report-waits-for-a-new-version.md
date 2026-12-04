# A rejected report waits for a new version

Every parse run reconciles which months to parse by comparing a month's newest archived version and the parser's version with the version its parsed holdings came from. A month the parser rejected has no parsed holdings, so it matched every time: each daily run parsed it again, failed in the same way, ended partial and kept its archive's status at needs attention indefinitely. Nothing could change the outcome except a new version of the report or of the parser.

A parse failure where the parser rejected the report is now recorded against the version of the report and the version of the parser. Later runs leave the month out until one of the two changes. Parse coverage still shows the month as failed, and only the run that met the failure ends partial for it. A failure of any other kind (the report missing from the archive, or the parsed holdings unwritable after retries) is still tried again by the next run, since the next run may succeed. The rule holds for every parse run that shares the reconcile. The register-report parse run already reads a report it couldn't read again only under a new parser version.

Sites:

- `apps/dashboard/src/server/holdings/months-to-parse.ts`
- `apps/dashboard/src/server/holdings/parse-steps.ts`
- `apps/dashboard/src/server/holdings/parse-coverage.ts`
- `apps/dashboard/src/components/admin/archive/attention.tsx`

Source: the KSEI parse run's December 2021 failure, 2 December 2026
