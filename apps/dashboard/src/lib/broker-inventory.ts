// Broker inventory math (spec apinrdw/kumora#437, "Dashboard: broker
// inventory read and math"): everything the Broker inventory tab shows,
// summed in the browser from one range read, with no refetch.
import {
  BrokerCode,
  type InvestorType,
  SHARES_PER_LOT,
  WibDate,
} from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { plain, price } from "@/lib/format"
import type {
  BrokerInventoryRead,
  CandleColumns,
} from "@/server/broker-totals/inventory"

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

// What the chart's net axis reads: what its nets count, and how its lines
// share it.
export interface NetAxis {
  readonly measure: Measure
  readonly scale: Scale
}

// A line's running nets as the chart plots them under `scale`: as they are
// on the one net axis, or under Own range from 0 at its lowest to 1 at its
// highest, a flat line at the middle. Its tag still prints the raw net.
// Decision: Own range keeps the lines on the right scale, its labels blank
// (apps/dashboard/docs/adr/0174-the-broker-inventory-chart-is-drawn-with-lightweight-charts.md)
export const plottedValues = (values: ReadonlyArray<number>, scale: Scale) =>
  Effect.sync((): ReadonlyArray<number> => {
    if (scale === "shared") return values
    const low = Math.min(...values)
    const span = Math.max(...values) - low
    return values.map((value) => (span === 0 ? 0.5 : (value - low) / span))
  })

// The investor type a foreign or domestic filter keeps.
const INVESTOR_TYPE = {
  foreign: "F",
  domestic: "D",
} as const satisfies Record<Exclude<Investor, "all">, InvestorType>

// Decision: a broker's foreign and domestic sides are never summed together
// (apps/dashboard/docs/adr/0173-broker-inventory-keeps-each-investor-type-apart.md)
//
// One broker code's sides of one investor type, written `AK.F`: the unit
// every figure of the tab sums, its rows and its lines.
export const BrokerPair = Schema.String.check(
  Schema.isPattern(/^[A-Z]{2}\.[DF]$/)
).pipe(Schema.brand("BrokerPair"))
export type BrokerPair = typeof BrokerPair.Type

// What a plotted line and a pinned Broker summary row are of: a pair, or a broker code alone
// for a chip's broker the lens saw no side of, whose line is flat at 0.
export type LineKey = BrokerPair | BrokerCode
export interface Line {
  readonly key: LineKey
  readonly broker: BrokerCode
  // Undefined for a broker code alone.
  readonly investorType: InvestorType | undefined
}

/** AK [F], or AK for a broker code alone. */
export const lineName = ({
  broker,
  investorType,
}: Pick<Line, "broker" | "investorType">) =>
  Effect.succeed(
    investorType === undefined ? broker : `${broker} [${investorType}]`
  )

// A span of axis days, first and last, as indexes into a read's days.
export type DaySpan = readonly [first: number, last: number]

// What the chart marks: the axis day hovered, else pinned, and the drag
// selection.
export interface DayFocus {
  readonly marked: number | undefined
  readonly selection?: DaySpan | undefined
}

const pairOf = (broker: BrokerCode, investorType: InvestorType) =>
  Effect.succeed(BrokerPair.make(`${broker}.${investorType}`))

const isPair: (key: LineKey) => key is BrokerPair = Schema.is(BrokerPair)

export const lineOf = (key: LineKey) =>
  Effect.succeed<Line>(
    isPair(key)
      ? {
          key,
          broker: BrokerCode.make(key.slice(0, 2)),
          investorType: key.endsWith("F") ? "F" : "D",
        }
      : { key, broker: key, investorType: undefined }
  )

// A plotted-brokers chip: the Top 5 net buy or Top 5 net sell group, one
// pair, or a broker code, which plots each pair of it the lens counts. The
// chart opens on both groups.
export const ChipGroup = Schema.Literals(["buy", "sell"])
export type ChipGroup = typeof ChipGroup.Type
export type Chip = ChipGroup | BrokerCode | BrokerPair
export const isGroup: (chip: Chip) => chip is ChipGroup = Schema.is(ChipGroup)
export const DEFAULT_CHIPS: ReadonlyArray<Chip> = ["buy", "sell"]

// One pair's buys and sells over the range, and its net under the lens.
// An average is undefined for a side it never traded.
export interface SummaryRow {
  readonly key: BrokerPair
  readonly broker: BrokerCode
  readonly investorType: InvestorType
  readonly buyLots: number
  readonly buyValue: number
  readonly avgBuy: number | undefined
  readonly sellLots: number
  readonly sellValue: number
  readonly avgSell: number | undefined
  readonly net: number
  // The trades on the side it leans (`leanFreq`).
  readonly freq: number
}

// What the Broker summary's footer counts: its brokers, the lots they
// traded, the range's trades counted, the trades its built days missed, and
// its gap days, which the sums skip.
export interface SummaryFooter {
  readonly brokers: number
  readonly lots: number
  readonly trades: number
  readonly missingTrades: number
  readonly gapDays: number
}

// The pairs each default group chip plots.
interface TopBrokers {
  readonly buy: ReadonlyArray<BrokerPair>
  readonly sell: ReadonlyArray<BrokerPair>
}

const TOP = 5

// What the lens makes of each totals row, indexed alike: whether it is a
// side the lens counts, and its net.
const rowsUnder = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens
) {
  const { investorType, buyLots, buyValue, sellLots, sellValue } = read.totals
  const length = investorType.length
  const counts: Array<boolean> = Array.from({ length })
  const net: Array<number> = Array.from({ length })
  for (let row = 0; row < length; row++) {
    counts[row] =
      lens.investor === "all" ||
      investorType[row] === INVESTOR_TYPE[lens.investor]
    net[row] =
      lens.measure === "lots"
        ? (buyLots[row] ?? 0) - (sellLots[row] ?? 0)
        : (buyValue[row] ?? 0) - (sellValue[row] ?? 0)
  }
  return { counts, net }
})

// Weighted by lots: value ÷ (lots × 100); undefined for no lots.
const average = (value: number, lots: number) =>
  Effect.succeed(lots === 0 ? undefined : value / (lots * SHARES_PER_LOT))

// Freq is the trades on the side a broker leans: its buy trades
// when its net lots are 0 or more, its sell trades otherwise, whatever the
// measure shown. Owner's rule, apinrdw/kumora#465.
// The net is compared in whole shares, so sums that cancel read as 0.
const leanFreq = ({
  buyLots,
  sellLots,
  buyFreq,
  sellFreq,
}: Pick<Sides, "buyLots" | "sellLots" | "buyFreq" | "sellFreq">) =>
  Effect.succeed(
    Math.round((buyLots - sellLots) * SHARES_PER_LOT) >= 0 ? buyFreq : sellFreq
  )

// The sides a totals row carries; `net` is the lens's.
const ROW_SIDES = [
  "buyLots",
  "buyValue",
  "buyAveraged",
  "sellLots",
  "sellValue",
  "sellAveraged",
  "buyFreq",
  "sellFreq",
] as const

// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
//
// Each totals row's sides: the read's columns, and its value times its
// day's average factor, which only the averages divide, so a rights issue
// moves Avg buy and Avg sell while every value sum stays raw.
const rowSides = Effect.fnUntraced(function* (read: BrokerInventoryRead) {
  const { totals, averageFactor } = read
  const averaged = (value: ReadonlyArray<number>) =>
    value.map(
      (figure, row) => figure * (averageFactor[totals.day[row] ?? -1] ?? 1)
    )
  return {
    ...totals,
    buyAveraged: averaged(totals.buyValue),
    sellAveraged: averaged(totals.sellValue),
  } satisfies Record<(typeof ROW_SIDES)[number], ReadonlyArray<number>>
})

// One pair's sums over the range under the lens.
type PairSums = { -readonly [Side in keyof Sides]: number }

// A totals row's pair, as a number that sorts in code order, then D before
// F: its broker's index into `brokers`, doubled, plus 1 for foreign.
const pairIndex = (broker: number, investorType: InvestorType | undefined) =>
  broker * 2 + (investorType === "F" ? 1 : 0)

// Whether axis day `day` lies in `span`; every day does with no span.
const dayInSpan = (day: number, span: DaySpan | undefined) =>
  Effect.succeed(span === undefined || (day >= span[0] && day <= span[1]))

// Each pair's sums under the lens over `span`, or the whole range, keyed
// by its `pairIndex`.
const sumsByPair = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  span: DaySpan | undefined
) {
  const { totals } = read
  const sides = yield* rowSides(read)
  const rows = yield* rowsUnder(read, lens)
  const sums = new Map<number, PairSums>()
  for (let row = 0; row < totals.day.length; row++) {
    if (!rows.counts[row] || !(yield* dayInSpan(totals.day[row] ?? -1, span)))
      continue
    const pair = pairIndex(totals.broker[row] ?? 0, totals.investorType[row])
    const sum = sums.get(pair) ?? {
      net: 0,
      buyLots: 0,
      buyValue: 0,
      buyAveraged: 0,
      sellLots: 0,
      sellValue: 0,
      sellAveraged: 0,
      buyFreq: 0,
      sellFreq: 0,
    }
    for (const side of ROW_SIDES) sum[side] += sides[side][row] ?? 0
    sum.net += rows.net[row] ?? 0
    sums.set(pair, sum)
  }
  return sums
})

// Every pair that traded the code in the range, or in `span`'s days, by
// net, highest first; ties in code order, D before F. Under All a broker
// that traded for both investor types has a row for each.
export const brokerSummary = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  span?: DaySpan
) {
  const sums = yield* sumsByPair(read, lens, span)
  const summary: Array<SummaryRow> = []
  for (const [pair, sum] of [...sums].sort(
    ([a, x], [b, y]) => y.net - x.net || a - b
  )) {
    const broker = read.brokers[Math.floor(pair / 2)] as BrokerCode
    const investorType = pair % 2 === 1 ? "F" : "D"
    summary.push({
      key: yield* pairOf(broker, investorType),
      broker,
      investorType,
      buyLots: sum.buyLots,
      buyValue: sum.buyValue,
      sellLots: sum.sellLots,
      sellValue: sum.sellValue,
      net: sum.net,
      avgBuy: yield* average(sum.buyAveraged, sum.buyLots),
      avgSell: yield* average(sum.sellAveraged, sum.sellLots),
      freq: yield* leanFreq(sum),
    })
  }
  return summary
})

// The broker codes `rows` name: a broker with a row for each investor type
// counts once.
const brokerCount = (rows: ReadonlyArray<SummaryRow>) =>
  Effect.succeed(new Set(rows.map(({ broker }) => broker)).size)

// Lots traded counts each lot once under All, as the day's
// volume does: every lot has a buy side and a sell side, so each side is
// half a lot. Under a filter, a trade with one side of that type counts
// half. Splitting a broker's sides by type moves no side between rows'
// sums. See spec apinrdw/kumora#437, "Broker summary".
//
// The Broker summary's footer for `summary`, from `read` over `span`'s
// days, or the whole range.
export const summaryFooter = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  summary: ReadonlyArray<SummaryRow>,
  span?: DaySpan
) {
  let sides = 0
  for (const { buyLots, sellLots } of summary) sides += buyLots + sellLots
  let trades = 0
  for (let k = 0; k < read.candles.trades.length; k++)
    if (yield* dayInSpan(read.candles.day[k] ?? -1, span))
      trades += read.candles.trades[k] ?? 0
  let missingTrades = 0
  let gapDays = 0
  for (let day = 0; day < read.days.length; day++) {
    if (!(yield* dayInSpan(day, span))) continue
    missingTrades += read.missingTrades[day] ?? 0
    if (read.built[day] === false) gapDays++
  }
  return {
    brokers: yield* brokerCount(summary),
    lots: sides / 2,
    trades,
    missingTrades,
    gapDays,
  } satisfies SummaryFooter
})

// The Broker summary's rows and footer over `span`'s days.
const spanSummary = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  span: DaySpan
) {
  const rows = yield* brokerSummary(read, lens, span)
  return { rows, footer: yield* summaryFooter(read, rows, span) }
})

// What the Broker summary reads (spec apinrdw/kumora#1065): the marked
// day, hovered or pinned, else the drag selection, else the range, whose
// rows and footer `range` already holds.
export const summaryRead = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  range: {
    readonly rows: ReadonlyArray<SummaryRow>
    readonly footer: SummaryFooter
  },
  focus: DayFocus
) {
  const span: DaySpan | undefined =
    focus.marked === undefined ? focus.selection : [focus.marked, focus.marked]
  return span === undefined ? range : yield* spanSummary(read, lens, span)
})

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

// A column of the Broker summary: a sortable one, or the Inventory
// sparkline's, which has no single figure to sort by.
export type ShownColumn = SummaryColumn | "inventory"

// The Broker summary's columns, in order (spec apinrdw/kumora#1065,
// "Columns"): compact by default, Broker, Inventory, Net, Avg buy, Avg sell
// and Freq; from 600px of the dock's width, Running net after Net while a
// day is marked, and Buy and Sell, in lots or value by the Measure, each
// before its average.
export const summaryColumns = (
  measure: Measure,
  { wide, marked }: { readonly wide: boolean; readonly marked: boolean }
) =>
  Effect.succeed<ReadonlyArray<ShownColumn>>([
    "broker",
    "inventory",
    "net",
    ...(wide && marked ? (["runningNet"] as const) : []),
    ...(wide ? ([measure === "lots" ? "buyLots" : "buyValue"] as const) : []),
    "avgBuy",
    ...(wide ? ([measure === "lots" ? "sellLots" : "sellValue"] as const) : []),
    "avgSell",
    "freq",
  ])

// Each pair's running net from the range's start through axis day `day`:
// its broker inventory on that day, the figure a plotted line reaches there.
export const runningNets = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  day: number
) {
  const rows = yield* brokerSummary(read, lens, [0, day])
  return new Map<LineKey, number>(rows.map(({ key, net }) => [key, net]))
})

// The sort after a click on `column`'s header: the same header flips it; a
// new one, or any from the default order, starts in its first direction.
export const nextSummarySort = Effect.fnUntraced(function* (
  sort: SummarySort | undefined,
  column: SummaryColumn
) {
  if (sort?.column === column)
    return { column, dir: sort.dir === "asc" ? "desc" : "asc" } as const
  return { column, dir: FIRST_DIR[column] } as const
})

// A sorted copy of `summary`, Running net read from `running`. An average
// of a side never traded, or a row with no running net, goes last either
// way; ties keep the summary's order. With no sort, the default order: Net
// buyers largest first, then Net sellers most negative first, spec
// apinrdw/kumora#1065.
export const sortSummary = Effect.fnUntraced(function* (
  summary: ReadonlyArray<SummaryRow>,
  sort: SummarySort | undefined,
  running?: ReadonlyMap<LineKey, number>
) {
  if (sort === undefined)
    return [...summary].sort(
      (a, b) =>
        Number(a.net <= 0) - Number(b.net <= 0) ||
        (a.net > 0 ? b.net - a.net : a.net - b.net)
    )
  const { column, dir } = sort
  const flip = dir === "asc" ? 1 : -1
  const at = (row: SummaryRow) =>
    column === "runningNet" ? running?.get(row.key) : row[column]
  return [...summary].sort((a, b) => {
    const x = at(a)
    const y = at(b)
    if (x === undefined || y === undefined)
      return Number(x === undefined) - Number(y === undefined)
    return (
      flip *
      (typeof x === "string" || typeof y === "string"
        ? String(x).localeCompare(String(y))
        : x - y)
    )
  })
})

// Top 5 net buy and Top 5 net sell: the five highest positive nets and the
// five lowest negative ones, each biggest first. A side with fewer has fewer.
export const topBrokers = Effect.fnUntraced(function* (
  summary: ReadonlyArray<SummaryRow>
) {
  return {
    buy: summary
      .filter(({ net }) => net > 0)
      .slice(0, TOP)
      .map(({ key }) => key),
    sell: summary
      .filter(({ net }) => net < 0)
      .reverse()
      .slice(0, TOP)
      .map(({ key }) => key),
  } satisfies TopBrokers
})

// One plotted line, the chip that plots it and its rank in that chip.
interface PlottedLine {
  readonly line: Line
  readonly chip: Chip
  readonly rank: number
}

// The lines one chip plots: a group's pairs in rank order; a pair, when the
// lens counts its type; a broker code's pairs in the summary, by net, or
// the code alone when it has none.
const chipLines = Effect.fnUntraced(function* (
  chip: Chip,
  summary: ReadonlyArray<SummaryRow>,
  top: TopBrokers,
  lens: Lens
) {
  if (isGroup(chip)) {
    const lines: Array<Line> = []
    for (const key of top[chip]) lines.push(yield* lineOf(key))
    return lines
  }
  const line = yield* lineOf(chip)
  if (line.investorType !== undefined)
    return lens.investor === "all" ||
      INVESTOR_TYPE[lens.investor] === line.investorType
      ? [line]
      : []
  const rows = summary.filter(({ broker }) => broker === chip)
  return rows.length === 0
    ? [line]
    : rows.map(({ key, broker, investorType }) => ({
        key,
        broker,
        investorType,
      }))
})

// The lines `chips` plot over `summary`, in chip order: a group's in its
// rank order. A line two chips name is plotted once, by the first.
export const plottedLines = Effect.fnUntraced(function* (
  chips: ReadonlyArray<Chip>,
  summary: ReadonlyArray<SummaryRow>,
  lens: Lens
) {
  const top = yield* topBrokers(summary)
  const plotted: Array<PlottedLine> = []
  for (const chip of chips)
    (yield* chipLines(chip, summary, top, lens)).forEach((line, rank) => {
      if (!plotted.some((each) => each.line.key === line.key))
        plotted.push({ line, chip, rank })
    })
  return plotted
})

// The chips without the single-broker chips that plot `line`: a broker
// code's other pairs in `summary` are kept as chips of their own.
const chipsWithout = (
  chips: ReadonlyArray<Chip>,
  line: Line,
  summary: ReadonlyArray<SummaryRow>
) =>
  Effect.sync(() =>
    chips.flatMap((chip): ReadonlyArray<Chip> => {
      if (chip === line.key) return []
      if (chip !== line.broker) return [chip]
      return summary
        .filter(
          ({ key, broker }) =>
            broker === line.broker && key !== line.key && !chips.includes(key)
        )
        .map(({ key }) => key)
    })
  )

// The chips after a click on an unplotted row's line: its pair's chip
// added under All, or under a filter its broker code's, as before the split.
export const plotRow = (chips: ReadonlyArray<Chip>, line: Line, lens: Lens) =>
  Effect.succeed<ReadonlyArray<Chip>>([
    ...chips,
    lens.investor === "all" ? line.key : line.broker,
  ])

// What Remove on a plotted line's pinned Broker summary row does: the
// single-broker chips that plot it go, a broker code's other pairs kept as
// chips of their own. A line a Top 5 chip still plots after that is hidden
// instead, since the group's chip stays.
export const removeLine = Effect.fnUntraced(function* (
  chips: ReadonlyArray<Chip>,
  line: Line,
  lens: Lens,
  summary: ReadonlyArray<SummaryRow>
) {
  const kept = yield* chipsWithout(chips, line, summary)
  const plotted = yield* plottedLines(kept, summary, lens)
  return {
    chips: kept,
    hide: plotted.some((each) => each.line.key === line.key),
  }
})

// The Broker summary's segments (spec apinrdw/kumora#1065): over what it
// reads, a Net buyer has a net above 0, a Net seller traded and has a net
// of 0 or below, and All holds every pair of the range, those that didn't
// trade there too.
export type Segment = "buyers" | "sellers" | "all"

const segmentOf = (row: SummaryRow) =>
  Effect.succeed<Exclude<Segment, "all">>(row.net > 0 ? "buyers" : "sellers")

// The Broker summary's rows over what it reads, `rows`, from the range's
// pairs, `range`: each plotted line pinned on top in plotted order, with
// its row, or none where it didn't trade, then the others in `segment` by
// `sort`, under All those that didn't trade last. Each segment's count
// counts the pinned rows too.
export const pinSummary = Effect.fnUntraced(function* <L extends Line>(
  {
    rows,
    range,
  }: {
    readonly rows: ReadonlyArray<SummaryRow>
    readonly range: ReadonlyArray<SummaryRow>
  },
  lines: ReadonlyArray<L>,
  sort: SummarySort | undefined,
  segment: Segment,
  running?: ReadonlyMap<LineKey, number>
) {
  const byKey = new Map<LineKey, SummaryRow>(rows.map((row) => [row.key, row]))
  const plotted = new Set(lines.map(({ key }) => key))
  const counts = { buyers: 0, sellers: 0, all: range.length }
  const shown: Array<SummaryRow> = []
  for (const row of rows) {
    const side = yield* segmentOf(row)
    counts[side]++
    if (!plotted.has(row.key) && (segment === "all" || segment === side))
      shown.push(row)
  }
  const absent =
    segment === "all"
      ? range.filter(({ key }) => !byKey.has(key) && !plotted.has(key))
      : []
  return {
    pinned: lines.map((line) => ({ line, row: byKey.get(line.key) })),
    rest: [
      ...(yield* sortSummary(shown, sort, running)).map((row) => ({
        line: row,
        row,
      })),
      ...absent.map((line) => ({ line, row: undefined })),
    ],
    counts,
  }
})

// A broker's sides under the lens, summed over some days.
interface Sides {
  readonly net: number
  readonly buyLots: number
  readonly buyValue: number
  readonly sellLots: number
  readonly sellValue: number
  // Value as the averages divide it: on today's basis.
  readonly buyAveraged: number
  readonly sellAveraged: number
  // The trades bought and sold in.
  readonly buyFreq: number
  readonly sellFreq: number
}

// One line's sides summed from the start of the range through each axis
// day: `net` is its broker inventory, the line the chart plots.
type ToDate = Line & {
  readonly [Side in keyof Sides]: ReadonlyArray<number>
}

// Sides summed over a span of days, with the averages and Freq they make.
interface SpanFigures extends Sides {
  readonly avgBuy: number | undefined
  readonly avgSell: number | undefined
  readonly freq: number
}

type Columns = { readonly [Side in keyof Sides]: Array<number> }

const zeroColumns = (length: number) =>
  Effect.sync((): Columns => ({
    net: Array.from({ length }, () => 0),
    buyLots: Array.from({ length }, () => 0),
    buyValue: Array.from({ length }, () => 0),
    buyAveraged: Array.from({ length }, () => 0),
    sellLots: Array.from({ length }, () => 0),
    sellValue: Array.from({ length }, () => 0),
    sellAveraged: Array.from({ length }, () => 0),
    buyFreq: Array.from({ length }, () => 0),
    sellFreq: Array.from({ length }, () => 0),
  }))

const runningSum = (column: ReadonlyArray<number>) =>
  Effect.sync(() => {
    let sum = 0
    return column.map((value) => (sum += value))
  })

// Each line's daily sums, zero until added to, and the same columns by
// `pairIndex` for a line of a pair `read` names. A broker code alone has
// no pair, so nothing adds to it.
const lineColumns = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lines: ReadonlyArray<Line>
) {
  const byPair = new Map<number, Columns>()
  const byLine = new Map<LineKey, Columns>()
  for (const line of lines) {
    const columns = yield* zeroColumns(read.days.length)
    byLine.set(line.key, columns)
    const broker = read.brokers.indexOf(line.broker)
    if (line.investorType !== undefined && broker !== -1)
      byPair.set(pairIndex(broker, line.investorType), columns)
  }
  return { byPair, byLine }
})

// Each of `lines`' sums to date, in their order. A gap or a day it didn't
// trade adds nothing, so the sums carry across it. A broker code alone
// sums nothing: its line is flat.
export const brokersToDate = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  lens: Lens,
  lines: ReadonlyArray<Line>
) {
  const { byPair, byLine } = yield* lineColumns(read, lines)
  const { totals } = read
  const sides = yield* rowSides(read)
  const rows = yield* rowsUnder(read, lens)
  for (let row = 0; row < totals.day.length; row++) {
    const sums = byPair.get(
      pairIndex(totals.broker[row] ?? -1, totals.investorType[row])
    )
    if (sums === undefined || !rows.counts[row]) continue
    const day = totals.day[row] ?? 0
    sums.net[day] = (sums.net[day] ?? 0) + (rows.net[row] ?? 0)
    for (const side of ROW_SIDES)
      sums[side][day] = (sums[side][day] ?? 0) + (sides[side][row] ?? 0)
  }
  const toDate = new Map<LineKey, ToDate>()
  for (const line of lines) {
    const sums = byLine.get(line.key) ?? (yield* zeroColumns(read.days.length))
    toDate.set(line.key, {
      key: line.key,
      broker: line.broker,
      investorType: line.investorType,
      net: yield* runningSum(sums.net),
      buyLots: yield* runningSum(sums.buyLots),
      buyValue: yield* runningSum(sums.buyValue),
      sellLots: yield* runningSum(sums.sellLots),
      sellValue: yield* runningSum(sums.sellValue),
      buyAveraged: yield* runningSum(sums.buyAveraged),
      sellAveraged: yield* runningSum(sums.sellAveraged),
      buyFreq: yield* runningSum(sums.buyFreq),
      sellFreq: yield* runningSum(sums.sellFreq),
    })
  }
  return toDate
})

// What a broker's to-date sums add up to over the days `first` to `last`.
const spanFigures = Effect.fnUntraced(function* (
  toDate: ToDate,
  first: number,
  last: number
) {
  const over = (side: keyof Sides) =>
    (toDate[side][last] ?? 0) - (first > 0 ? (toDate[side][first - 1] ?? 0) : 0)
  const buyLots = over("buyLots")
  const buyValue = over("buyValue")
  const sellLots = over("sellLots")
  const sellValue = over("sellValue")
  const buyAveraged = over("buyAveraged")
  const sellAveraged = over("sellAveraged")
  const sides = {
    net: over("net"),
    buyLots,
    buyValue,
    buyAveraged,
    sellLots,
    sellValue,
    sellAveraged,
    buyFreq: over("buyFreq"),
    sellFreq: over("sellFreq"),
  }
  return {
    ...sides,
    avgBuy: yield* average(buyAveraged, buyLots),
    avgSell: yield* average(sellAveraged, sellLots),
    freq: yield* leanFreq(sides),
  } satisfies SpanFigures
})

// One day's candle.
export interface DayCandle {
  readonly open: number
  readonly high: number
  readonly low: number
  readonly close: number
}

// Candle `k` of `candles`.
export const candleAt = (candles: CandleColumns, k: number) =>
  Effect.succeed<DayCandle>({
    open: candles.open[k] ?? 0,
    high: candles.high[k] ?? 0,
    low: candles.low[k] ?? 0,
    close: candles.close[k] ?? 0,
  })

/** O 9,150 H 9,400 L 9,100 C 9,350, as letter and price pairs. */
export const candleFigures = (candle: DayCandle) =>
  Effect.forEach(["open", "high", "low", "close"] as const, (side) =>
    Effect.map(price(candle[side]), (text) => ({
      letter: side.charAt(0).toUpperCase(),
      text,
    }))
  )

// The candles of axis days `first` to `last`, by their index.
const candlesIn = (read: BrokerInventoryRead, first: number, last: number) =>
  Effect.succeed(
    read.candles.day.flatMap((day, k) =>
      day >= first && day <= last ? [k] : []
    )
  )

// The price change over axis days `first` to `last`, in %: from the first
// candle's open to the last one's close, so a one-day selection shows that
// day's move. Undefined with no candle in the span.
const priceChange = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  first: number,
  last: number
) {
  const { candles } = read
  const inSpan = yield* candlesIn(read, first, last)
  return yield* percentChange(
    candles.open[inSpan[0] ?? -1],
    candles.close[inSpan.at(-1) ?? -1]
  )
})

// The move from `from` to `to`, in %; none without both, or from 0.
const percentChange = (from: number | undefined, to: number | undefined) =>
  Effect.succeed(
    from === undefined || to === undefined || from === 0
      ? undefined
      : ((to - from) / from) * 100
  )

// The candle axis days `first` to `last` make, its first open, highest
// high, lowest low and last close, and the lots they traded. Neither with
// no candle in the span.
const spanCandle = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  first: number,
  last: number
) {
  const { candles } = read
  const inSpan = yield* candlesIn(read, first, last)
  const [opened, closed] = [inSpan[0], inSpan.at(-1)]
  if (opened === undefined || closed === undefined)
    return { candle: undefined, volume: undefined }
  const pick = (side: "high" | "low" | "volume") =>
    inSpan.map((k) => candles[side][k] ?? 0)
  return {
    candle: {
      open: candles.open[opened] ?? 0,
      high: Math.max(...pick("high")),
      low: Math.min(...pick("low")),
      close: candles.close[closed] ?? 0,
    } satisfies DayCandle,
    volume: pick("volume").reduce((sum, lots) => sum + lots, 0),
  }
})

// The Stock page header's figures for a read: its newest candle's day and
// close, and the change over the whole Range, by the status line's rule.
// Undefined for a Range without a candle.
export interface RangeQuote {
  readonly day: WibDate
  readonly close: number
  readonly change: number | undefined
}

export const rangeQuote = Effect.fnUntraced(function* (
  read: BrokerInventoryRead
) {
  const last = read.candles.day.length - 1
  const day = read.days[read.candles.day[last] ?? -1]
  const close = read.candles.close[last]
  if (day === undefined || close === undefined) return undefined
  return {
    day,
    close,
    change: yield* priceChange(read, 0, read.days.length - 1),
  } satisfies RangeQuote
})

// The Stock page header's figures over `window`: the read's quote, and how
// the Range reads, by its preset or "the range" for Custom.
export const headerQuote = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  window: InventoryWindow
) {
  return {
    range: "range" in window ? window.range : "the range",
    figures: yield* rangeQuote(read),
  }
})

// The status line over the chart and the Broker summary: the marked day,
// hovered or pinned, with its candle, its change in % from the close of the
// candle before it and its volume in lots, none of them on a gap or, for the
// change, on the range's first candle; or else the drag selection's, or
// with none the whole Range's, first and last days, how many days it
// covers and its price change in %, and for the selection the candle its
// days make and the lots they traded, neither with no candle in it.
interface SpanStatus {
  readonly from: WibDate
  readonly to: WibDate
  readonly days: number
  readonly change: number | undefined
}

export type StatusFigures =
  | {
      readonly kind: "day"
      readonly day: WibDate
      readonly candle: DayCandle | undefined
      readonly change: number | undefined
      readonly volume: number | undefined
    }
  | (SpanStatus & {
      readonly kind: "selection"
      readonly candle: DayCandle | undefined
      readonly volume: number | undefined
    })
  | (SpanStatus & { readonly kind: "range" })

export const statusFigures = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  focus: DayFocus
) {
  const { candles, days } = read
  if (focus.marked !== undefined) {
    const k = candles.day.indexOf(focus.marked)
    return {
      kind: "day",
      day: days[focus.marked] as WibDate,
      candle: k === -1 ? undefined : yield* candleAt(candles, k),
      // None on a gap, whose index is -1, or on the range's first candle.
      change:
        k < 1
          ? undefined
          : yield* percentChange(candles.close[k - 1], candles.close[k]),
      volume: k === -1 ? undefined : candles.volume[k],
    } satisfies StatusFigures
  }
  const [first, last] = focus.selection ?? [0, days.length - 1]
  const span = {
    from: days[first] as WibDate,
    to: days[last] as WibDate,
    days: last - first + 1,
    change: yield* priceChange(read, first, last),
  }
  return focus.selection === undefined
    ? ({ kind: "range", ...span } satisfies StatusFigures)
    : ({
        kind: "selection",
        ...span,
        ...(yield* spanCandle(read, first, last)),
      } satisfies StatusFigures)
})

// One of the Avg lines on the price axis: a broker's average buy or sell
// price over a period, tagged `AK [F] avg buy 1,245`, or `AK [F] B 1,245`
// where the plot can't hold the whole tag.
export interface AvgLine {
  readonly key: LineKey
  readonly side: "buy" | "sell"
  readonly price: number
  readonly label: string
  readonly compact: string
}

// The Avg buy and Avg sell lines of each line of `toDate`, over `selection`,
// else the whole Range. A side the period never traded has no line.
export const avgLines = Effect.fnUntraced(function* (
  read: BrokerInventoryRead,
  toDate: ReadonlyMap<LineKey, ToDate>,
  selection: DaySpan | undefined
) {
  const [first, last] = selection ?? [0, read.days.length - 1]
  const drawn: Array<AvgLine> = []
  for (const sums of toDate.values()) {
    const { key } = sums
    const { avgBuy, avgSell } = yield* spanFigures(sums, first, last)
    const name = yield* lineName(sums)
    for (const [side, at] of [
      ["buy", avgBuy],
      ["sell", avgSell],
    ] as const)
      if (at !== undefined) {
        const figure = yield* plain(at)
        drawn.push({
          key,
          side,
          price: at,
          label: `${name} avg ${side} ${figure}`,
          compact: `${name} ${side === "buy" ? "B" : "S"} ${figure}`,
        })
      }
  }
  return drawn
})

// Runs of consecutive unbuilt days, as [first, last] day indexes.
export const gapRuns = Effect.fnUntraced(function* (
  built: ReadonlyArray<boolean>
) {
  const runs: Array<DaySpan> = []
  built.forEach((isBuilt, day) => {
    if (isBuilt) return
    const last = runs.at(-1)
    if (last !== undefined && last[1] === day - 1)
      runs[runs.length - 1] = [last[0], day]
    else runs.push([day, day])
  })
  return runs
})

// A read's last candle's close, and whether it rose from the day before's (or,
// with no day before, from its open).
export const lastClose = (candles: CandleColumns) =>
  Effect.sync(() => {
    const last = candles.close.length - 1
    const close = candles.close[last]
    if (close === undefined) return undefined
    const before = candles.close[last - 1] ?? candles.open[last] ?? close
    return { close, rising: close >= before }
  })

// One ex-date's marker on the chart: its axis day and its tag, `SS 1:5`,
// `RS 3:2` or `HMETD 9:1`, with `· not adjusted` for a factor of 1 and
// `· held` for a held corporate action.
export interface ExDateMark {
  readonly day: number
  readonly tag: string
}

const KIND_TAG = {
  split: "SS",
  reverse_split: "RS",
  rights_issue: "HMETD",
} as const satisfies Record<
  BrokerInventoryRead["exDates"][number]["kind"],
  string
>

const STATE_TAG = {
  adjusted: "",
  unadjusted: " · not adjusted",
  held: " · held",
} as const satisfies Record<
  BrokerInventoryRead["exDates"][number]["state"],
  string
>

// The markers of `exDates` on the axis of `days`.
export const exDateMarks = (
  days: ReadonlyArray<WibDate>,
  exDates: BrokerInventoryRead["exDates"]
) =>
  Effect.sync((): ReadonlyArray<ExDateMark> =>
    exDates.flatMap(({ day, kind, oldShares, newShares, state }) => {
      const at = days.indexOf(day)
      return at === -1
        ? []
        : [
            {
              day: at,
              tag: `${KIND_TAG[kind]} ${oldShares}:${newShares}${STATE_TAG[state]}`,
            },
          ]
    })
  )
