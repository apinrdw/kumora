# Only Production calls a service billed by use

A service billed by each call, such as the dashboard's Workers AI, is bound on Production alone (`paysForOutsideCalls`), and every other Stage calls none of it: a Preview, Staging, a Dev stage or a test never spends, and an app's code there treats the missing binding as the service being off, never as it failing. Production is where real disclosures arrive and where the spend is worth it; the other Stages run on fakes and recorded replies. Binding it on Staging too was the alternative, to test the real service before a Release, but every PR's Preview copies Staging's setup, and one runaway run there would bill like Production.

Sites:

- `apps/dashboard/alchemy.run.ts`
- `packages/deploy/src/target.ts`

Source: apinrdw/kumora#1105, apinrdw/kumora#1130
