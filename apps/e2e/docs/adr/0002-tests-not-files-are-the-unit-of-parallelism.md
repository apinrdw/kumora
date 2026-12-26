# Tests, not files, are the unit of parallelism

Playwright runs e2e tests, not files, in parallel, so one file's tests can run on different workers. A file whose tests form a sequence says so with a serial describe, or with the `default` mode when its tests only must not run at once and a failure of one should skip no other: the disclosure status is of the whole archive, so a test that empties or completes it can't run beside those that seed days into it.

Sites:

- `apps/e2e/playwright.config.ts`
- `apps/e2e/tests/disclosures-admin.spec.ts`
- `apps/e2e/tests/stocks.spec.ts`

Source: apinrdw/kumora#168
