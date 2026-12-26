import { configDefaults, defineConfig } from "vitest/config"

import { testTimeout } from "../../vitest.timeout.mts"

// The tests in workerd: a test file ending in `.workerd.test.ts` runs in the
// workerd project. `vp run --filter dashboard test:workerd` runs them alone.
const WORKERD = "tests/**/*.workerd.test.ts"
// Decision: the whole busy day runs on request, outside vp run check and CI
// (apps/dashboard/docs/adr/0011-the-whole-busy-day-runs-outside-pnpm-check-and-ci.md)
const WHOLE_DAY = "tests/**/whole-day.workerd.test.ts"

// Tests run in Node without vite.config.ts and its TanStack Start plugins.
// Vite transforms JSX on its own, so the suites need only the path aliases.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Report fixtures load as base64 data URLs (`?inline`): lint keeps node:fs
  // out of tests.
  assetsInclude: ["**/*.pdf", "**/*.xlsx", "**/*.zip"],
  test: {
    // Two workers, isolation kept on, set when CI's runner had 2 cores. It has
    // 4 now, and CI splits the suite over runners instead (TEST_SHARD,
    // .github/workflows/ci.yml): four workers are unmeasured (#1185). Turning
    // isolation off saves 18 s but leaks happy-dom documents between files
    // (#171).
    maxWorkers: 2,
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
      { extends: true, test: { name: "whole-day", include: [WHOLE_DAY] } },
    ],
  },
})
