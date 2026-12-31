# Tests, not files, are the unit of parallelism

Playwright runs e2e tests, not files, in parallel, so one file's tests can run on different workers. A file whose tests form a sequence says so with a serial describe, or with the `default` mode when its tests only must not run at once and a failure of one should skip no other: the disclosure status is of the whole archive, so a test that empties or completes it can't run beside those that seed days into it.

CI's `--shard` never splits a serial or `default` group, so a long one sets how fast e2e can be. Broker inventory and Investor Harbor each took about 8 minutes that way. Where a sequence only needs its tests one at a time and in order, and no test reads what an earlier one left, it is a project with `workers: 1` instead, as the trading-day specs are (ADR-0001): one machine runs it as before, and each shard seeds a store of its own. Such tests have a spec file of their own, as Broker inventory's do beside the Stock page's other tabs.

Playwright gives each shard a run of neighbouring tests, and the slow trading-day tests sit together, so a reporter deals that project's tests to the shards in turn instead, needing no recorded times. A trading-day spec therefore ties no tests together with a mode, a `beforeAll` or an `afterAll`: the deal would split them.

Sites:

- `apps/e2e/playwright.config.ts`
- `apps/e2e/support/deal-shards.test.ts`
- `apps/e2e/support/deal-shards.ts`
- `apps/e2e/tests/disclosures-admin.spec.ts`
- `apps/e2e/tests/investor-harbor.spec.ts`
- `apps/e2e/tests/stocks-broker-inventory.spec.ts`

Source: apinrdw/kumora#168, apinrdw/kumora#1185, apinrdw/kumora#1253
