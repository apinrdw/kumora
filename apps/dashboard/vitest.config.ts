import { availableParallelism } from "node:os"

import { configDefaults, defineConfig } from "vitest/config"

import { testTimeout } from "../../vitest.timeout.mts"

// The tests in workerd: a test file ending in `.workerd.test.ts` runs in the
// workerd project. `vp run --filter dashboard test:workerd` runs them alone.
const WORKERD = "tests/**/*.workerd.test.ts"
// Decision: the whole busy day runs on request, outside vp run check and CI
// (apps/dashboard/docs/adr/0011-the-whole-busy-day-runs-outside-pnpm-check-and-ci.md)
const WHOLE_DAY = "tests/**/whole-day.workerd.test.ts"
// Its project is there only for its own script, `test:whole-day`, which sets
// this: a run of a folder of tests takes every project along.
const runsWholeDay = process.env.RUN_WHOLE_DAY !== undefined

// Tests run in Node without vite.config.ts and its TanStack Start plugins.
// Vite transforms JSX on its own, so the suites need only the path aliases.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Report fixtures load as base64 data URLs (`?inline`): lint keeps node:fs
  // out of tests.
  assetsInclude: ["**/*.pdf", "**/*.xlsx", "**/*.zip"],
  test: {
    // A quarter of the cores, as `vp run e2e:evidence` takes, since sessions
    // share the dev machine: its 16 cores ran the suite in 413 s with two
    // workers, 274 s with four and 232 s with six. CI's runner has 4 cores and
    // keeps two, since more are unmeasured there (#1185): it splits the suite
    // over runners instead (TEST_SHARD, .github/workflows/ci.yml). Turning
    // isolation off saves 18 s but leaks happy-dom documents between files
    // (#171).
    maxWorkers: Math.max(2, Math.floor(availableParallelism() / 4)),
    testTimeout,
    // Decision: the workerd tests run with the unit tests in vp run check and CI
    // (apps/dashboard/docs/adr/0012-workerd-tests-run-with-the-unit-tests.md)
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [...configDefaults.exclude, WORKERD],
        },
      },
      {
        extends: true,
        test: {
          name: "workerd",
          include: [WORKERD],
          exclude: [...configDefaults.exclude, WHOLE_DAY],
        },
      },
      ...(runsWholeDay
        ? [
            {
              extends: true as const,
              test: { name: "whole-day", include: [WHOLE_DAY] },
            },
          ]
        : []),
    ],
  },
})
