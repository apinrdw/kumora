// What the Broker inventory tab's view can hold (stock-search.ts): its range,
// lens, Scale, chips and the Broker summary's sort and segment. Kept from the
// tab's math (broker-inventory.ts), because every page loads what a route's URL
// parser imports.
import { type BrokerCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

// The range presets, in the order the tab offers them; 3M is the default.
export const RANGE_PRESETS = ["2W", "1M", "3M", "6M", "YTD", "1Y"] as const
export type RangePreset = (typeof RANGE_PRESETS)[number]
export const DEFAULT_RANGE = "3M" satisfies RangePreset

// The days a read covers: a preset ending on the newest built day, or a
// Custom From/To.
export type InventoryWindow =
  | { readonly range: RangePreset }
  | { readonly from: WibDate; readonly to: WibDate }

// `day` moved by `parts`, back for negative ones. A month end past the
// shorter month clamps to its last day.
export const shiftDay = (
  day: WibDate,
  parts: Partial<DateTime.DateTime.PartsForMath>
) =>
  Effect.succeed(
    WibDate.make(
      DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(day), parts))
    )
  )

// The day after the date `back` (negative parts) before `to`: the first day
// of a span of that length ending on `to`.
const spanStart = Effect.fnUntraced(function* (
  to: WibDate,
  back: Partial<DateTime.DateTime.PartsForMath>
) {
  return yield* shiftDay(yield* shiftDay(to, back), { days: 1 })
})

// The first day of `preset` when it ends on `to`.
export const rangeStart = Effect.fnUntraced(function* (
  preset: RangePreset,
  to: WibDate
) {
  switch (preset) {
    case "2W":
      return yield* spanStart(to, { days: -14 })
    case "1M":
      return yield* spanStart(to, { months: -1 })
    case "3M":
      return yield* spanStart(to, { months: -3 })
    case "6M":
      return yield* spanStart(to, { months: -6 })
    case "YTD":
      return WibDate.make(`${to.slice(0, 4)}-01-01`)
    case "1Y":
      return yield* spanStart(to, { years: -1 })
  }
})

// A Custom range is at most 2 years, so the read stays about
// 80 K rows for a liquid code; a From further back is moved up to 2 years
// before To. See spec apinrdw/kumora#437, "Range".
export const customFrom = Effect.fnUntraced(function* (
  from: WibDate,
  to: WibDate
) {
  const earliest = yield* spanStart(to, { years: -2 })
  return from < earliest ? earliest : from
})

// The first and the newest built day, both null before any build.
export interface BuiltSpan {
  readonly earliest: WibDate | null
  readonly newest: WibDate | null
}

// The Custom range Broker inventory reads for From and To: it ends on the
// newest built day at the latest. Its From is after its To where every built
// day is before From.
export const customWindow = Effect.fnUntraced(function* (
  from: WibDate,
  to: WibDate,
  newest: BuiltSpan["newest"]
) {
  const end = newest !== null && newest < to ? newest : to
  return { from: yield* customFrom(from, end), to: end }
})

// What a figure counts: net lots or net value, over every side or only the
// foreign or domestic ones.
export type Measure = "lots" | "value"
export type Investor = "all" | "foreign" | "domestic"
export interface Lens {
  readonly measure: Measure
  readonly investor: Investor
}
// Net lots over every side.
export const DEFAULT_LENS = {
  measure: "lots",
  investor: "all",
} as const satisfies Lens

// How the plotted lines share the chart's height: each stretched by its own
// lowest and highest net over the range, or all on one net axis, to compare
// sizes.
export type Scale = "own" | "shared"
export const DEFAULT_SCALE = "own" satisfies Scale

// Decision: a broker's foreign and domestic sides are never summed together
// (apps/dashboard/docs/adr/0173-broker-inventory-keeps-each-investor-type-apart.md)
//
// One broker code's sides of one investor type, written `AK.F`: the unit
// every figure of the tab sums, its rows and its lines.
export const BrokerPair = Schema.String.check(
  Schema.isPattern(/^[A-Z]{2}\.[DF]$/)
).pipe(Schema.brand("BrokerPair"))
export type BrokerPair = typeof BrokerPair.Type

// A plotted-brokers chip: the Top 5 net buy or Top 5 net sell group, one
// pair, or a broker code, which plots each pair of it the lens counts. The
// chart opens on both groups.
export const ChipGroup = Schema.Literals(["buy", "sell"])
export type ChipGroup = typeof ChipGroup.Type
export type Chip = ChipGroup | BrokerCode | BrokerPair
export const isGroup: (chip: Chip) => chip is ChipGroup = Schema.is(ChipGroup)
export const DEFAULT_CHIPS: ReadonlyArray<Chip> = ["buy", "sell"]

// The Broker summary's sort (spec apinrdw/kumora#925): a column and its
// direction. With none picked, `undefined`, it runs in the default order,
// by side (`sortSummary`), and no header shows a sort (spec apinrdw/kumora#1065).
export const SummaryColumn = Schema.Literals([
  "broker",
  "buyLots",
  "buyValue",
  "avgBuy",
  "sellLots",
  "sellValue",
  "avgSell",
  "net",
  "runningNet",
  "freq",
])
export type SummaryColumn = typeof SummaryColumn.Type
export const SortDir = Schema.Literals(["asc", "desc"])
export type SortDir = typeof SortDir.Type
export interface SummarySort {
  readonly column: SummaryColumn
  readonly dir: SortDir
}

// The direction a click on a column's new header starts it in: a figure
// highest first, Broker from A.
export const FIRST_DIR: Readonly<Record<SummaryColumn, SortDir>> = {
  broker: "asc",
  buyLots: "desc",
  buyValue: "desc",
  avgBuy: "desc",
  sellLots: "desc",
  sellValue: "desc",
  avgSell: "desc",
  net: "desc",
  runningNet: "desc",
  freq: "desc",
}

// The Broker summary's segments (spec apinrdw/kumora#1065): over what it
// reads, a Net buyer has a net above 0, a Net seller traded and has a net
// of 0 or below, and All holds every pair of the range, those that didn't
// trade there too.
export type Segment = "buyers" | "sellers" | "all"
