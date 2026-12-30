# A rejected report waits for a new version or an admin's run

Every parse run reconciles which months to parse by comparing a month's newest archived version and the parser's version with the version its parsed holdings came from. A month the parser rejected has no parsed holdings, so it matched every time: each daily run parsed it again, failed in the same way, ended partial and kept its archive's status at needs attention indefinitely. Nothing could change the outcome except a new version of the report or of the parser.

A parse failure where the parser rejected the report is now recorded against the version of the report and the version of the parser. Later scheduled runs leave the month out until one of the two changes. Parse coverage still shows the month as failed, and only the run that met the failure ends partial for it. A failure of any other kind (the report missing from the archive, or the parsed holdings unwritable after retries) is still tried again by the next run, since the next run may succeed. The rule holds for every parse run that shares the reconcile. The register-report parse run already reads a report it couldn't read again only under a new parser version.

A run an admin starts leaves out nothing: it tries every rejected report again, and a month it reads loses its recorded rejection. A parser fix that only stops a rejection changes nothing that is stored, so it raises no parser version, and before this no run read the reports it had rejected: the above-5% report of 14 December 2026 stayed without its holders after its fix was in Production. Raising the version instead has every stored report of the kind parsed again, about 80 minutes for the 706 days of above-5% reports. So after such a fix is released, one Parse now on the kind reads them. The cost is that a report the parser still can't read fails again in that run, which ends partial and shows it until the next scheduled run.

Sites:

- `apps/dashboard/src/server/holdings/months-to-parse.ts`
- `apps/dashboard/src/server/holdings/month-replace.ts`
- `apps/dashboard/src/server/holdings/parse-steps.ts`
- `apps/dashboard/src/server/holdings/parse-coverage.ts`
- `apps/dashboard/src/components/admin/archive/attention.tsx`

Source: the KSEI parse run's December 2021 failure, 2 December 2026; the admin's run, #1351
