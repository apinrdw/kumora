// The brokers found for a stock's whole Insider tab list, reported and
// inferred, and the filed rows one of them is found on (spec
// apinrdw/kumora#1177, ticket #1183): what the tab's broker filter offers and
// keeps. A row's brokers come from KSEI's record, matched in code, and from
// answers judged by the built days, in another database, so no SQL can pick
// the rows. They are picked here, before stock-page.ts cuts its page, by the
// rule that draws a row's Brokers cell (`listedBrokers`).
import type { BrokerCode, StockCode } from "@workspace/relay"
import { Effect } from "effect"

import { groupBy } from "@/lib/group-by"

import { readBuiltDays } from "../broker-totals/db.ts"
import { currentAnswers, namedMatches } from "../inferred-brokers/read.ts"
import { type ReportedBrokers, stockKseiRecords } from "./ksei-moves.ts"
import { listedBrokers } from "./transactions.ts"

// `code`'s KSEI records (stockKseiRecords) and the built days, which a page's rows need too; the
// broker codes found, in order; and the report keys of the filed rows that
// list `chosen`, a KSEI move's own brokers telling for it. The custodian
// without a code is no broker to choose.
//
// It reads every named match of the stock on each page, since the filter offers
// them all: about 700 D1 rows for the stock with the most ownership changes
// (CYBR's 182 ownership changes and 332 holder-days since October 2025, on 26
// Dec 2026). The matches come in batches folded one by one, so what is held
// grows only with the rows `chosen` keeps.
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
export const stockBrokers = Effect.fn("stockBrokers")(function* (
  code: StockCode,
  chosen: BrokerCode | undefined
) {
  const [records, built, first] = yield* Effect.all(
    [stockKseiRecords(code), readBuiltDays, namedMatches(code, undefined)],
    { concurrency: "unbounded" }
  )
  const codes = new Set<BrokerCode>()
  const kept = new Set<string>()
  const found = (brokers: ReportedBrokers, report?: string) =>
    Effect.sync(() => {
      for (const broker of brokers) {
        if (broker === "custodian") continue
        codes.add(broker)
        if (broker === chosen && report !== undefined) kept.add(report)
      }
    })
  for (const { ksei } of records.unfiled) yield* found(ksei.brokers)
  const reportedOf = (report: string) =>
    Effect.map(records.recordOf(report), (record) => record?.reported)
  for (const report of records.filed)
    yield* found(yield* listedBrokers([], yield* reportedOf(report)), report)
  let batch: Effect.Success<ReturnType<typeof namedMatches>> | undefined = first
  while (batch !== undefined) {
    const answers = yield* currentAnswers(batch.rows, built)
    for (const [report, own] of yield* groupBy(answers, (each) => each.report))
      yield* found(yield* listedBrokers(own, yield* reportedOf(report)), report)
    batch = batch.after && (yield* namedMatches(code, batch.after))
  }
  return { records, built, codes: [...codes].sort(), kept }
})
