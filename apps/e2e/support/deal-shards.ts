import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter"

// The project whose tests are dealt, by its name in playwright.config.ts.
const TRADING_DAY = "trading-day"

// `TestRun` is no export of @playwright/test/reporter.
type Deal = Parameters<NonNullable<Reporter["preprocess"]>>[0]

// The projects a run is for, without those they wait on, which every shard
// runs whole.
const ownProjects = (suite: Suite) => {
  const waitedOn = new Set(
    suite.suites.flatMap((project) => project.project()?.dependencies ?? [])
  )
  return suite.suites.filter(
    (project) => !waitedOn.has(project.project()?.name ?? "")
  )
}

/**
 * Deals the trading-day tests to the shards in turn, test by test. Playwright
 * gives a shard a run of neighbours, and the slow tests sit together: one job
 * took 465 s where another took 190 s (apinrdw/kumora#1253). Each shard still
 * runs its tests in file order. Every other project keeps Playwright's split.
 */
// Decision: tests, not files, run in parallel; a sequence is one group or has one worker
// (apps/e2e/docs/adr/0002-tests-not-files-are-the-unit-of-parallelism.md)
export default class DealShards implements Reporter {
  preprocess({ config, suite, testRun }: Deal) {
    const { shard }: FullConfig = config
    const [project, ...others] = ownProjects(suite)
    if (
      shard !== null &&
      others.length === 0 &&
      project?.project()?.name === TRADING_DAY
    ) {
      testRun.skipSharding()
      for (const [at, test] of project.allTests().entries())
        if (at % shard.total !== shard.current - 1) testRun.exclude(test)
    }
    return Promise.resolve()
  }
}
