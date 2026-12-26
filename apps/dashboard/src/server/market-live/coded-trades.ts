// A sealed day's trades of some stocks, each with its broker codes, as the
// day's object (broker-codes.ts) and its tape in R2 (cold-tape.ts) hand them
// to the inferred broker run (../inferred-brokers/day-trades.ts).
import type { RunningTrade } from "@workspace/relay"
import { Effect } from "effect"

import { ObjectPath } from "./routes.ts"

// One trade: its time (epoch ms; null when a walk filled it in), code,
// price, lots, board, buyer and seller.
export type CodedTradeRow = readonly [
  time: number | null,
  code: string,
  price: number,
  lots: number,
  board: RunningTrade["board"],
  buyer: string,
  seller: string,
]

// A page a hot day answers, and the last chunk it read; null past the day's
// last chunk.
export interface CodedTradesPage {
  readonly trades: ReadonlyArray<CodedTradeRow>
  readonly last: number | null
}

// The object's path for the page after chunk `after`, -1 for the first.
export const codedTradesPath = (codes: ReadonlySet<string>, after: number) =>
  Effect.sync(
    () =>
      `${ObjectPath.codedTrades}?${new URLSearchParams({ after: String(after), codes: [...codes].join(",") })}`
  )

export const decodeCodedTradesAsk = (search: URLSearchParams) =>
  Effect.sync(() => ({
    after: Number(search.get("after")),
    codes: new Set((search.get("codes") ?? "").split(",")),
  }))

// What a day that moved to R2 answers, so an ask that found it hot fails and
// its retry reads R2.
export const codedTradesMoved = Effect.sync(
  () => new Response(null, { status: 410 })
)
