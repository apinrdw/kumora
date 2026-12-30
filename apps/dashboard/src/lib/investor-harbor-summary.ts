// The Holdings summary (spec apinrdw/kumora#1053, "Holdings summary"): what a
// holder holds, or what is held through a custodian, valued and ranked from
// the focus's view alone.
import type { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"

import { type BandHolder, type FocusView, largestOf } from "./investor-harbor"
import { FIVE_PERCENT } from "./investor-harbor-control"
import { type Band, valueOf } from "./investor-harbor-graph"

// How many of the largest the summary ranks.
const RANKED = 3

// A holding the summary counts: a holder's stake in a stock, or a holder's
// shares in a stock through a custodian.
interface SummaryHolding {
  readonly holder: HolderKey
  readonly code: StockCode
  readonly band: Band
  // In rupiah; undefined when its stock has no close, or its split is held.
  readonly value: number | undefined
}

// One the summary ranks: a holder's stock, or a holder through a custodian.
interface SummaryRanked {
  readonly key: string
  // The holder's name around a custodian, the stock's issuer around a holder.
  readonly name: string | undefined
  // Its stock, or the stocks the holder holds through the custodian.
  readonly codes: ReadonlyArray<StockCode>
  // In rupiah.
  readonly value: number
}

export interface HoldingsSummary {
  readonly holdings: number
  readonly stocks: number
  readonly holders: number
  // A holder's stakes at 5% or more, and its largest stake; none around a
  // custodian, which has no bands.
  readonly above: number
  readonly largest: BandHolder | undefined
  // The values there are, summed; undefined when none has one.
  readonly value: number | undefined
  // The largest by value, most first: a holder's stocks, or the holders
  // through a custodian, each its value through it summed.
  readonly ranked: ReadonlyArray<SummaryRanked>
  // The holdings with no value, and why: the closes couldn't be read, or by
  // code, the stocks with no close and those whose split is held.
  readonly without: number
  readonly unvalued:
    | "not read"
    | {
        readonly noClose: ReadonlyArray<StockCode>
        readonly splitHeld: ReadonlyArray<StockCode>
      }
  // The stocks valued by shares from before a split, by code, with its
  // ex-date (`uncountedSplits`).
  readonly uncounted: ReadonlyArray<readonly [StockCode, WibDate]>
}

// A holder's stakes in both bands, or the holder-and-stock pairs held
// through a custodian, each its shares there summed over its accounts.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const holdingsOf = Effect.fnUntraced(function* (focus: FocusView) {
  if (focus.kind !== "custodian")
    return focus.bands.flatMap(({ holders }) =>
      holders.map(({ holder, code, band, value }): SummaryHolding => ({
        holder,
        code,
        band,
        value,
      }))
    )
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
  const holdings: Array<SummaryHolding> = []
  // Only the above-5% report lists accounts.
  const band = "5%"
  for (const { holder, code, shares } of pairs.values())
    holdings.push({
      holder,
      code,
      band,
      value: yield* valueOf({ code, band, shares }, focus.stocks.prices),
    })
  return holdings
})

// The largest by value: a holder's stocks, or the holders through a
// custodian, in its book's order.
const rankedOf = (focus: FocusView) =>
  Effect.sync((): ReadonlyArray<SummaryRanked> => {
    const ranked =
      focus.kind === "custodian"
        ? focus.book.holders.flatMap(({ key, name, stocks, value }) =>
            value === undefined ? [] : [{ key, name, codes: stocks, value }]
          )
        : focus.bands
            .flatMap(({ holders }) => holders)
            .flatMap(({ code, issuerName, value }) =>
              value === undefined
                ? []
                : [{ key: code, name: issuerName, codes: [code], value }]
            )
            .sort(
              (a, b) =>
                b.value - a.value ||
                (a.name ?? "").localeCompare(b.name ?? "") ||
                a.key.localeCompare(b.key)
            )
    return ranked.slice(0, RANKED)
  })

export const holdingsSummaryOf = Effect.fnUntraced(function* (
  focus: FocusView
) {
  const { closes, uncounted } = focus.stocks
  const holdings = yield* holdingsOf(focus)
  const valued = holdings.filter(({ value }) => value !== undefined)
  const unvalued = holdings.filter(({ value }) => value === undefined)
  const codes = [...new Set(unvalued.map(({ code }) => code))].sort()
  const oldShares = new Map(
    valued.flatMap(({ code, band }) => {
      const exDate = uncounted[band].get(code)
      return exDate === undefined ? [] : [[code, exDate] as const]
    })
  )
  return {
    holdings: holdings.length,
    stocks: new Set(holdings.map(({ code }) => code)).size,
    holders: new Set(holdings.map(({ holder }) => holder)).size,
    // By the stake, whichever band reports it, as the Control bar counts.
    above: focus.bands
      .flatMap(({ holders }) => holders)
      .filter(
        ({ percentageHundredths }) => percentageHundredths >= FIVE_PERCENT
      ).length,
    largest: yield* largestOf(focus.bands),
    value:
      valued.length === 0
        ? undefined
        : valued.reduce((sum, { value = 0 }) => sum + value, 0),
    ranked: yield* rankedOf(focus),
    without: unvalued.length,
    unvalued:
      closes === "not read"
        ? closes
        : {
            noClose: codes.filter((code) => !closes.has(code)),
            splitHeld: codes.filter((code) => closes.has(code)),
          },
    uncounted: [...oldShares].sort(([a], [b]) => a.localeCompare(b)),
  } satisfies HoldingsSummary as HoldingsSummary
})
