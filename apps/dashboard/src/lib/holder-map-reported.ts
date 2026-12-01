// The stocks whose register report names a holder focus, or a stock focus's
// owners (spec apinrdw/kumora#835, stories 9 and 10), each with the rows that
// name them.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey, Month } from "@/domain/holdings"
import type {
  HolderMapLink,
  HolderMapRead,
} from "@/server/holdings/holder-map-schema"

import { type MapOwner, ownersByKey } from "./holder-map-owners"

const NONE: ReadonlySet<HolderKey> = new Set()

// A stock and its report as of the day.
export interface ReportedStock {
  readonly code: StockCode
  readonly issuerName: string | undefined
  readonly period: Month
  readonly published: WibDate
  // The PDF on IDX's site.
  readonly url: string
  // A holder focus itself, or each of a stock focus's owners it names.
  readonly owners: ReadonlyArray<MapOwner>
}

export const reportedOf = Effect.fnUntraced(function* (
  { reported, links, hops }: Pick<HolderMapRead, "reported" | "links" | "hops">,
  issuers: ReadonlyMap<StockCode, string>
) {
  const codes = new Set(reported.map(({ code }) => code))
  const held = new Map<StockCode, Map<HolderKey, HolderMapLink>>()
  for (const link of [...links, ...hops]) {
    if (!codes.has(link.code)) continue
    const holders = held.get(link.code) ?? new Map()
    held.set(link.code, holders.set(link.holder, link))
  }
  const stocks: Array<ReportedStock> = []
  for (const { code, report, owners } of reported)
    stocks.push({
      code,
      issuerName: issuers.get(code),
      period: report.period,
      published: report.day,
      url: report.url,
      owners: yield* ownersByKey(owners, held.get(code) ?? new Map(), NONE),
    })
  return stocks
})
