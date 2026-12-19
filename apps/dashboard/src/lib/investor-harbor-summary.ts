// The Holdings summary (spec apinrdw/kumora#1053, "Holdings summary"): what a
// holder holds, or what is held through a custodian, valued and ranked from
// the focus's view alone.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"

import { type BandHolder, type FocusView, largestOf } from "./investor-harbor"
import { valueOf } from "./investor-harbor-graph"

// How many of the largest the summary ranks.
const RANKED = 3

// A holding the summary counts: a holder's stake in a stock, or a holder's
// shares in a stock through a custodian.
interface SummaryHolding {
  readonly key: string
  // The holder's name around a custodian, the stock's issuer around a holder.
  readonly name: string | undefined
  readonly code: StockCode
  // In rupiah; undefined when its stock has no close.
  readonly value: number | undefined
}

export interface HoldingsSummary {
  readonly holdings: number
  readonly stocks: number
  readonly holders: number
  // A holder's stakes at 5% and above, and its largest stake; none around a
  // custodian, which has no bands.
  readonly above: number
  readonly largest: BandHolder | undefined
  // The values there are, summed; undefined when none has one.
  readonly value: number | undefined
  // The largest by value, most first.
  readonly ranked: ReadonlyArray<SummaryHolding>
  // The holdings with no value, and their stocks by code.
  readonly without: number
  readonly unvalued: ReadonlyArray<StockCode>
}

type Holding = SummaryHolding & { readonly holder: HolderKey }

// A holder's stakes in both bands, or the holder-and-stock pairs held
// through a custodian, each its shares there summed over its accounts.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const holdingsOf = Effect.fnUntraced(function* (focus: FocusView) {
  if (focus.kind !== "custodian")
    return focus.bands.flatMap(({ holders }) =>
      holders.map(({ holder, code, issuerName, value }): Holding => ({
        key: code,
        holder,
        name: issuerName,
        code,
        value,
      }))
    )
  const names = new Map(focus.book.holders.map(({ key, name }) => [key, name]))
  const pairs = new Map<
    string,
    { holder: HolderKey; code: StockCode; shares: number }
  >()
  for (const { custodian, holder, code, shares } of focus.accounts) {
    if (custodian !== focus.id) continue
    const key = `${holder} ${code}`
    pairs.set(key, {
      holder,
      code,
      shares: (pairs.get(key)?.shares ?? 0) + shares,
    })
  }
  const holdings: Array<Holding> = []
  for (const [key, { holder, code, shares }] of pairs)
    holdings.push({
      key,
      holder,
      name: names.get(holder) ?? holder,
      code,
      value: yield* valueOf({ code, shares }, focus.stocks.closes),
    })
  return holdings
})

export const holdingsSummaryOf = Effect.fnUntraced(function* (
  focus: FocusView
) {
  const holdings = yield* holdingsOf(focus)
  const valued = holdings.filter(({ value }) => value !== undefined)
  const unvalued = holdings.filter(({ value }) => value === undefined)
  return {
    holdings: holdings.length,
    stocks: new Set(holdings.map(({ code }) => code)).size,
    holders: new Set(holdings.map(({ holder }) => holder)).size,
    above: focus.bands.find(({ band }) => band === "5%")?.holders.length ?? 0,
    largest: yield* largestOf(focus.bands),
    value:
      valued.length === 0
        ? undefined
        : valued.reduce((sum, { value = 0 }) => sum + value, 0),
    ranked: valued
      .sort(
        (a, b) =>
          (b.value ?? 0) - (a.value ?? 0) ||
          (a.name ?? "").localeCompare(b.name ?? "") ||
          a.code.localeCompare(b.code)
      )
      .slice(0, RANKED)
      .map(({ key, name, code, value }) => ({ key, name, code, value })),
    without: unvalued.length,
    unvalued: [...new Set(unvalued.map(({ code }) => code))].sort(),
  } satisfies HoldingsSummary as HoldingsSummary
})
