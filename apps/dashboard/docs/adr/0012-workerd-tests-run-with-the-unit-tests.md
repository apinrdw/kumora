# Workerd tests run with the unit tests

Every test that runs in workerd, a `*.workerd.test.ts` file, is in the dashboard's `workerd` Vitest project, so `vp run check` and CI's unit-tests job run them with the rest of the unit tests. They are quick enough to run on every check, and running them in CI is what catches a regression in a row budget or in memory. The whole busy day is the one exception (ADR 0011). Today the project holds the row budgets, which run the day object (`row-budgets.workerd.test.ts`), the zip reader's memory test (`zip.workerd.test.ts`), and a wait on another request's promise (`shared-promise.workerd.test.ts`).

Sites:

- `apps/dashboard/vitest.config.ts`

Source: apinrdw/kumora#880
