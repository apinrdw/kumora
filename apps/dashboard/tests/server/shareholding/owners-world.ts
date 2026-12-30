// Investor Harbor's world with register reports: the above-5% and above-1%
// fixtures parsed as in investor-harbor.test.ts, and register reports listed by a
// fake IDX, stored by a real disclosure run and parsed by a real parse run into
// the same HoldingsDb.
import { assert } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  type InvestorHarborSearch,
  queryOf,
} from "@/lib/investor-harbor-search"
import { findFoci } from "@/lib/investor-harbor-find"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorHarborSearchList } from "@/server/holdings/investor-harbor-search-list"
import { above1ParseRuns } from "@/server/shareholding/above-1-parse"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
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

export const code = (text: string) => StockCode.make(text)
export const key = (text: string) => HolderKey.make(text)
export const day = (text: string) => WibDate.make(text)

// The map of `search`, as of `asOf` where a test pins a day.
export const readOf = (
  w: Parsed,
  search: InvestorHarborSearch,
  asOf?: WibDate
) =>
  Effect.flatMap(queryOf(search), (query) =>
    investorHarborRead(query, asOf)
  ).pipe(
    Effect.provide(
      Layer.mergeAll(
        w.holdings.layer,
        memoryBrokerTotalsDb().layer,
        memoryArchiveDb().layer
      )
    )
  )

export const focusOf = Effect.fnUntraced(function* (
  w: Parsed,
  search: InvestorHarborSearch,
  asOf?: WibDate
) {
  const { focus } = yield* investorHarborView(yield* readOf(w, search, asOf))
  assert.isDefined(focus)
  return focus
})
export type Focus = Effect.Success<ReturnType<typeof focusOf>>

// The stocks a focus's panel lists as reporting it or its owners, with whom.
export const reported = (focus: Focus) =>
  focus.reported.map((stock) => [
    stock.code,
    ...stock.owners.map((owner) => owner.key),
  ])

// What the search finds, and what each says it is.
export const found = Effect.fnUntraced(function* (
  w: Parsed,
  query: string,
  asOf?: string
) {
  const list = yield* investorHarborSearchList(
    asOf === undefined ? undefined : day(asOf)
  ).pipe(Effect.provide(w.holdings.layer))
  return (yield* findFoci(list, query, 50)).map((match) =>
    match.kind === "holder"
      ? `${match.reportedAs === undefined ? "holder" : "holder and owner"} ${match.key}`
      : match.kind === "owner"
        ? `owner ${match.key}${match.of === undefined ? "" : ` of ${match.of}`}`
        : match.code
  )
})

// A block of `stock` on a trading day, its shares in one account of
// `account`'s.
export const listBlock = (
  { holdings: { database } }: Parsed,
  stock: string,
  block: {
    readonly no: number
    readonly name: string
    readonly holder: string
    readonly account: string
    readonly shares: number
    readonly on?: string
  }
) => {
  const { no, name, holder, account, shares, on = "2026-11-20" } = block
  database
    .prepare(
      `INSERT INTO above_5_holder VALUES (?, ?, ?, 'CONTOH TBK', ?, ?, ?, ?)`
    )
    .run(on, stock, no, name, holder, shares, shares)
  database
    .prepare(
      `INSERT INTO above_5_account VALUES (?, ?, ?, 1, 'PT CUSTODIAN', ?,
        'local', NULL, NULL, ?)`
    )
    .run(on, stock, no, account, shares)
}
