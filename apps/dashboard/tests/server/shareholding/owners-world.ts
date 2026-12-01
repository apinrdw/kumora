// The Holder map's world with register reports: the above-5% and above-1%
// fixtures parsed as in holder-map.test.ts, and register reports listed by a
// fake IDX, stored by a real disclosure run and parsed by a real parse run into
// the same HoldingsDb.
import { assert } from "@effect/vitest"
import { Effect } from "effect"

import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import type { Published } from "../disclosures/fake-idx.ts"
import { editPdf } from "../holdings/pdf-of.ts"
import { fixture, reportOf, reportsWorld } from "../register-reports/world.ts"
import { archiveAndParse, runParse, world } from "./above-5-world.ts"

export type File = Uint8Array<ArrayBuffer>
export type Filed = readonly [
  stock: string,
  file: File,
  changes?: Partial<Published>,
]

// The holdings parsed, then the register reports `filed`.
export const parsed = Effect.fnUntraced(function* (
  ...filed: ReadonlyArray<Filed>
) {
  const w = world({ withAbove1: true })
  yield* archiveAndParse(w, "cron-2026-11-25")
  yield* runParse(above1ParseRuns)(w, "cron-2026-11-25")
  const reports = reportsWorld(w.holdings)
  for (const [stock, file, changes] of filed)
    reports.publish(reportOf(stock, changes), file)
  yield* reports.archive()
  const { outcome } = yield* reports.parse
  assert.include(["complete", "partial"], outcome)
  return w
})
export type Parsed = Effect.Success<ReturnType<typeof parsed>>

// BYAN's report, its one direct owner named `name` instead.
export const naming = (name: string) =>
  editPdf(fixture("byan-2026-10"), (content) =>
    content.replaceAll("(Dato' DR. Low Tuck Kwong)", `(${name})`)
  )
