import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { TestConsole } from "effect/testing"

import { CheckFailed } from "./lib/check.mts"
import {
  checkPageModules,
  type ClientBuild,
  type ClientFile,
} from "./page-modules.mts"

const routes = "apps/dashboard/src/routes"
const strip = "apps/dashboard/src/lib/market-strip.ts"
const dayView = "apps/dashboard/src/components/day-view.tsx"
const charts =
  "node_modules/.pnpm/@tanstack+charts@1.5.0/node_modules/@tanstack/charts/dist"

const file = (given: Partial<ClientFile> & { name: string }): ClientFile => ({
  isEntry: false,
  route: undefined,
  gzipBytes: 1000,
  imports: [],
  modules: [],
  ...given,
})

const rules = [
  { page: "The entry", keepOut: [strip] },
  {
    page: "Market Summary",
    route: `${routes}/_app/market-summary.tsx`,
    keepOut: [dayView, "@tanstack/charts"],
  },
]

// Market Ocean loads both modules, and Market Summary's chart loads the chart
// library in a file of its own, so every rule holds.
const files = {
  entry: file({
    name: "index.js",
    isEntry: true,
    imports: ["react.js"],
    // What the router reads of a route before it opens: no component.
    modules: [`${routes}/_app/market-ocean.tsx`],
  }),
  react: file({ name: "react.js", gzipBytes: 60_000 }),
  shell: file({ name: "_app.js", route: `${routes}/_app.tsx` }),
  ocean: file({
    name: "market-ocean.js",
    route: `${routes}/_app/market-ocean.tsx`,
    imports: ["index.js"],
    modules: [strip, dayView],
  }),
  summary: file({
    name: "market-summary.js",
    route: `${routes}/_app/market-summary.tsx`,
    imports: ["index.js", "shared.js"],
    modules: [`${routes}/_app/market-summary.tsx?tsr-split=component`],
  }),
  shared: file({ name: "shared.js", gzipBytes: 2500 }),
  line: file({ name: "ihsg-line.js", modules: [`${charts}/line.js`] }),
}

const build = (
  changed: Partial<Record<keyof typeof files, Partial<ClientFile>>> = {},
  importers: Record<string, ReadonlyArray<string>> = {}
): ClientBuild => ({
  files: Object.entries(files).map(([key, whole]) => ({
    ...whole,
    ...changed[key as keyof typeof files],
  })),
  importers: new Map(Object.entries(importers)),
})

const findingsOf = Effect.fnUntraced(function* (client: ClientBuild) {
  const error = yield* Effect.flip(checkPageModules(client, rules))
  assert.instanceOf(error, CheckFailed)
  return error.findings
})

describe("checkPageModules", () => {
  it.effect("passes when each module stays out, and prints the sizes", () =>
    Effect.gen(function* () {
      yield* checkPageModules(build(), rules)
      assert.deepStrictEqual(yield* TestConsole.logLines, [
        "JavaScript each dashboard page starts with (gzip), printed only:",
        "    61.0 KB  the entry",
        "    62.0 KB  _app.tsx",
        "    63.0 KB  _app/market-ocean.tsx",
        "    65.5 KB  _app/market-summary.tsx",
        "3 modules stay out of the pages that don't need them.",
      ])
    })
  )

  it.effect("names the page, the module and what imports it", () =>
    Effect.gen(function* () {
      const page = `${routes}/_app/market-summary.tsx`
      assert.deepStrictEqual(
        yield* findingsOf(
          build(
            { summary: { modules: [`${page}?tsr-split=component`, dayView] } },
            // Market Ocean's component isn't loaded here, so it is not to
            // blame.
            {
              [dayView]: [
                `${routes}/_app/market-ocean.tsx?tsr-split=component`,
                `${page}?tsr-split=component`,
              ],
            }
          )
        ),
        [`Market Summary loads ${dayView}, imported by ${page}`]
      )
    })
  )

  it.effect("finds a module in a file that another file imports", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* findingsOf(build({ react: { modules: [strip] } })),
        [`The entry loads ${strip}`]
      )
    })
  )

  it.effect("counts the layout a page is drawn in as the page's", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* findingsOf(build({ shell: { modules: [dayView] } })),
        [`Market Summary loads ${dayView}`]
      )
    })
  )

  it.effect("names a package once, with its importers outside it", () =>
    Effect.gen(function* () {
      const chart = "apps/dashboard/src/components/ihsg-line.tsx"
      assert.deepStrictEqual(
        yield* findingsOf(
          build(
            {
              shared: {
                modules: [chart, `${charts}/line.js`, `${charts}/scale.js`],
              },
            },
            {
              // The package's index leaves no code of its own.
              [`${charts}/index.js`]: [chart],
              [`${charts}/line.js`]: [`${charts}/index.js`],
              [`${charts}/scale.js`]: [`${charts}/line.js`],
            }
          )
        ),
        [`Market Summary loads @tanstack/charts, imported by ${chart}`]
      )
    })
  )

  it.effect("fails on a listed module that no file holds", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* findingsOf(build({ ocean: { modules: [dayView] } })),
        [
          `${strip} is in no file of the client build. Was it renamed, moved or deleted? Correct the list in scripts/page-modules.mts.`,
        ]
      )
    })
  )

  it.effect("fails on a listed page, or an entry, that no file holds", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* findingsOf(
          build({ entry: { isEntry: false }, summary: { route: undefined } })
        ),
        [
          "The client build has no entry file.",
          `The client build has no file for Market Summary (${routes}/_app/market-summary.tsx). Was its route renamed, moved or deleted? Correct the list in scripts/page-modules.mts.`,
        ]
      )
    })
  )
})
