// Market Ocean Bubbles' header strip (spec apinrdw/kumora#427, "The header
// strip"): the day's regular-board value and frequency over every code, the
// Breadth groups, and IHSG's change.
import { StockCode, type RecordedDay, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { lastPrice, type MarketFlow } from "@/lib/bubbles"

/**
 * A code's figures in a Breadth list; volume in lots, as the flow holds it,
 * and its Relative volume, absent without a Volume baseline by now.
 */
const BreadthRow = Schema.Struct({
  code: StockCode,
  last: Schema.Number,
  change: Schema.Number,
  changePercent: Schema.Number,
  value: Schema.Number,
  volume: Schema.Number,
  rvol: Schema.optionalKey(Schema.Number),
  frequency: Schema.Number,
})
export type BreadthRow = typeof BreadthRow.Type

/** A Breadth row's figures by name: what a Breadth list sorts by. */
export const BreadthColumn = Schema.Literals(
  Object.keys(BreadthRow.fields) as Array<keyof BreadthRow>
)

/** The Breadth groups, in the order every page lists them. */
export const BreadthGroup = Schema.Literals(["up", "down", "unchanged"])
export type BreadthGroup = typeof BreadthGroup.Type

/** Each Breadth group's name, and the colour its count takes. */
export const BREADTH_GROUPS: Readonly<
  Record<BreadthGroup, { readonly name: string; readonly tone: string }>
> = {
  up: { name: "Up", tone: "text-up" },
  down: { name: "Down", tone: "text-down" },
  unchanged: { name: "Unchanged", tone: "" },
}

// Spec apinrdw/kumora#1022: a group's count is its rows' length, so the
// header's counts and the Breadth lists never disagree.
export type Breadth = Readonly<Record<BreadthGroup, ReadonlyArray<BreadthRow>>>

export interface MarketStrip {
  readonly value: number
  readonly frequency: number
  readonly breadth: Breadth
}

/**
 * A code's Breadth group, Market Ocean's rule for any one day: Up, Down or
 * Unchanged by its last price against its previous close; none with no
 * trade on the day or no previous close known.
 */
export const breadthGroupOf = (
  frequency: number,
  last: number | undefined,
  previousClose: number | undefined
) =>
  Effect.succeed<BreadthGroup | undefined>(
    frequency === 0 || last === undefined || previousClose === undefined
      ? undefined
      : last > previousClose
        ? "up"
        : last < previousClose
          ? "down"
          : "unchanged"
  )

// The day so far over every code `flow` holds, each code in its Breadth
// group.
export const marketStrip = Effect.fnUntraced(function* (flow: MarketFlow) {
  let value = 0
  let frequency = 0
  const breadth: Record<BreadthGroup, Array<BreadthRow>> = {
    up: [],
    down: [],
    unchanged: [],
  }
  for (const [code, held] of flow.codes) {
    const { day, previousClose } = held
    value += day.value
    frequency += day.frequency
    const last = lastPrice(held)
    const group = yield* breadthGroupOf(day.frequency, last, previousClose)
    if (
      group === undefined ||
      last === undefined ||
      previousClose === undefined
    )
      continue
    const change = last - previousClose
    const baseline = flow.baselines[code]
    breadth[group].push({
      code,
      last,
      change,
      changePercent: previousClose === 0 ? 0 : (change / previousClose) * 100,
      value: day.value,
      volume: day.volume,
      ...(baseline === undefined ? {} : { rvol: day.volume / baseline }),
      frequency: day.frequency,
    })
  }
  return { value, frequency, breadth } satisfies MarketStrip
})

// IHSG's change % at `last`, against the newest sealed day before `today`
// whose IHSG close the day strip recorded. An IHSG frame carries no previous
// close (trading-day.ts), so the strip is the only source; none without it.
export const ihsgChange = (
  last: number,
  days: ReadonlyArray<RecordedDay>,
  today: WibDate
) =>
  Effect.sync(() => {
    let newest: RecordedDay | undefined
    for (const day of days)
      if (
        day.day < today &&
        day.ihsg !== undefined &&
        (newest === undefined || day.day > newest.day)
      )
        newest = day
    const close = newest?.ihsg?.close
    return close === undefined || close === 0
      ? undefined
      : ((last - close) / close) * 100
  })
