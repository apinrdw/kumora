// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// summed up part by part. Each part is one pure function of the day's Day
// close (and, for the parts that read them, its broker totals).
import {
  BrokerCode,
  SectorName,
  StockCode,
  UNCLASSIFIED,
  WibDate,
  isTradingDay,
  type Candle,
  type InvestorType,
  type Sector,
} from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { changePercent, count, listed, price, rupiahShort } from "@/lib/format"
import { BreadthGroup, breadthGroupOf } from "@/lib/market-strip"

/**
 * One traded stock code's Day close. Value is in rupiah and volume in lots,
 * over every board; `regularValue` is the regular board's value alone. The
 * previous close is the exchange's, absent when no frame carried it.
 */
const DayClose = Schema.Struct({
  code: StockCode,
  last: Schema.Number,
  previousClose: Schema.optionalKey(Schema.Number),
  open: Schema.Number,
  high: Schema.Number,
  low: Schema.Number,
  value: Schema.Number,
  volume: Schema.Number,
  frequency: Schema.Number,
  regularValue: Schema.Number,
})
export type DayClose = typeof DayClose.Type

// A code's change % on the day against the exchange's previous close; none
// without one.
const changePercentOf = ({ last, previousClose }: DayClose) =>
  Effect.succeed(
    previousClose === undefined || previousClose === 0
      ? undefined
      : ((last - previousClose) / previousClose) * 100
  )

/** Breadth's counts: how many codes are in each Breadth group. */
const BreadthCounts = Schema.Record(BreadthGroup, Schema.Number)
export type BreadthCounts = typeof BreadthCounts.Type

/**
 * Breadth over `closes`, under Market Ocean's rule (`breadthGroupOf`). Any
 * set of codes: the whole market, or one sector's.
 */
export const breadthOf = Effect.fnUntraced(function* (
  closes: ReadonlyArray<DayClose>
) {
  const counts = { up: 0, down: 0, unchanged: 0 }
  for (const { frequency, last, previousClose } of closes) {
    const group = yield* breadthGroupOf(frequency, last, previousClose)
    if (group !== undefined) counts[group] += 1
  }
  return counts satisfies BreadthCounts
})

/**
 * One sector's Sector change on the day: its codes' change % weighted by
 * each one's day value (none when no code with a previous close traded),
 * their total value, and their Breadth. Not IDX's sector index.
 */
const SectorChange = Schema.Struct({
  sector: SectorName,
  change: Schema.optionalKey(Schema.Number),
  value: Schema.Number,
  breadth: BreadthCounts,
})
export type SectorChange = typeof SectorChange.Type

/**
 * Each sector with a code in `closes`, by `sectorOf`: highest Sector change
 * first, sectors with none after them, and Unclassified, the codes with no
 * sector, last.
 */
export const sectorsOf = Effect.fnUntraced(function* (
  closes: ReadonlyArray<DayClose>,
  sectorOf: (code: StockCode) => Sector | undefined
) {
  const groups = new Map<SectorName, Array<DayClose>>()
  for (const close of closes) {
    const sector = sectorOf(close.code) ?? UNCLASSIFIED
    const group = groups.get(sector)
    if (group === undefined) groups.set(sector, [close])
    else group.push(close)
  }
  const sectors: Array<SectorChange> = []
  for (const [sector, group] of groups) {
    let value = 0
    let weighted = 0
    let weight = 0
    for (const close of group) {
      value += close.value
      const change = yield* changePercentOf(close)
      if (change === undefined) continue
      weighted += change * close.value
      weight += close.value
    }
    sectors.push({
      sector,
      ...(weight === 0 ? {} : { change: weighted / weight }),
      value,
      breadth: yield* breadthOf(group),
    })
  }
  const rank = ({ sector, change }: SectorChange) =>
    sector === UNCLASSIFIED ? 2 : change === undefined ? 1 : 0
  return sectors.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (b.change ?? 0) - (a.change ?? 0) ||
      a.sector.localeCompare(b.sector)
  )
})

/**
 * A code as a ranked list shows it: its last price, its change % against
 * the exchange's previous close (none without one), and its day's value in
 * rupiah, volume in lots and frequency over every board.
 */
const RankedCode = Schema.Struct({
  code: StockCode,
  last: Schema.Number,
  changePercent: Schema.optionalKey(Schema.Number),
  value: Schema.Number,
  volume: Schema.Number,
  frequency: Schema.Number,
})
export type RankedCode = typeof RankedCode.Type

const rankedOf = Effect.fnUntraced(function* (close: DayClose) {
  const { code, last, value, volume, frequency } = close
  const change = yield* changePercentOf(close)
  return {
    code,
    last,
    ...(change === undefined ? {} : { changePercent: change }),
    value,
    volume,
    frequency,
  } satisfies RankedCode
})

/**
 * The most rows a list holds. A narrow screen shows the first ten; a wide one
 * shows as many as fit its height and scrolls to the rest.
 */
const LIST_ROWS = 50

// The first `LIST_ROWS` of `rows` by `by`, largest first, ties by `name` A
// to Z.
const topRows = <A>(
  rows: ReadonlyArray<A>,
  by: (row: A) => number,
  name: (row: A) => string
) =>
  Effect.sync(() =>
    [...rows]
      .sort(
        (a, b) =>
          by(b) - by(a) || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)
      )
      .slice(0, LIST_ROWS)
  )

// The first `LIST_ROWS` codes by `by`, ties by code A to Z.
const topCodes = (
  rows: ReadonlyArray<RankedCode>,
  by: (row: RankedCode) => number
) => topRows(rows, by, ({ code }) => code)

/** The regular-board value, in rupiah, a code needs to be a Top gainer or loser. */
export const GAINERS_FLOOR = 1e9

/** Top gainers and Top losers: up to `LIST_ROWS` codes each. */
const GainersAndLosers = Schema.Struct({
  gainers: Schema.Array(RankedCode),
  losers: Schema.Array(RankedCode),
})
export type GainersAndLosers = typeof GainersAndLosers.Type

/**
 * The codes that rose most and those that fell most by change %, ties by code A to Z, among codes that traded at least `GAINERS_FLOOR` on the
 * regular board, so an illiquid code jumping on a few lots stays out.
 */
export const gainersAndLosersOf = Effect.fnUntraced(function* (
  closes: ReadonlyArray<DayClose>
) {
  const moved = yield* Effect.forEach(
    closes.filter(({ regularValue }) => regularValue >= GAINERS_FLOOR),
    rankedOf
  )
  const change = (row: RankedCode) => row.changePercent ?? 0
  return {
    gainers: yield* topCodes(
      moved.filter((row) => change(row) > 0),
      change
    ),
    losers: yield* topCodes(
      moved.filter((row) => change(row) < 0),
      (row) => -change(row)
    ),
  } satisfies GainersAndLosers
})

/** What Most active can rank by: value, volume in lots, or frequency. */
const ActiveBy = Schema.Literals(["value", "volume", "frequency"])
export type ActiveBy = typeof ActiveBy.Type

/** Most active: up to `LIST_ROWS` codes under each ranking. */
const MostActive = Schema.Record(ActiveBy, Schema.Array(RankedCode))
export type MostActive = typeof MostActive.Type

/**
 * The codes with the most value, the most volume and the most
 * frequency over every board, ties by code A to Z; a code that didn't trade
 * is in none.
 */
export const mostActiveOf = Effect.fnUntraced(function* (
  closes: ReadonlyArray<DayClose>
) {
  const traded = yield* Effect.forEach(
    closes.filter(({ frequency }) => frequency > 0),
    rankedOf
  )
  return {
    value: yield* topCodes(traded, (row) => row.value),
    volume: yield* topCodes(traded, (row) => row.volume),
    frequency: yield* topCodes(traded, (row) => row.frequency),
  } satisfies MostActive
})

/** IHSG's close, and its change from the trading day before when known. */
const IhsgClose = Schema.Struct({
  close: Schema.Number,
  change: Schema.optionalKey(Schema.Number),
  changePercent: Schema.optionalKey(Schema.Number),
})
export type IhsgClose = typeof IhsgClose.Type

// The trading day before `day`, none when the schedule doesn't bake its
// year.
const tradingDayBefore = Effect.fnUntraced(function* (day: WibDate) {
  for (let days = 1; ; days++) {
    const earlier = WibDate.make(
      DateTime.formatIsoDate(
        DateTime.add(DateTime.makeUnsafe(day), { days: -days })
      )
    )
    const trading = yield* isTradingDay(earlier).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
    )
    if (trading === undefined) return undefined
    if (trading) return earlier
  }
})

/** The IHSG close a day's Day close kept, none when the day had no IHSG frame. */
export interface KeptIhsgClose {
  readonly day: WibDate
  readonly ihsgClose: number | undefined
}

/**
 * IHSG on `day`, at the close its Day close kept; its change is from the
 * close the trading day before kept, and none when that day kept none.
 * IHSG's frames carry no previous close, so nothing else gives it.
 */
export const ihsgOf = Effect.fnUntraced(function* (
  day: WibDate,
  close: number | undefined,
  before: KeptIhsgClose | undefined
) {
  if (close === undefined) return undefined
  const previous = before?.ihsgClose
  if (
    previous === undefined ||
    previous === 0 ||
    before?.day !== (yield* tradingDayBefore(day))
  )
    return { close } satisfies IhsgClose
  const change = close - previous
  return {
    close,
    change,
    changePercent: (change / previous) * 100,
  } satisfies IhsgClose
})

/** The highest and lowest price `candles` reached, none without a candle. */
export const dayRangeOf = (
  candles: ReadonlyArray<Pick<Candle, "high" | "low">>
) =>
  Effect.sync(() =>
    candles.length === 0
      ? undefined
      : {
          high: Math.max(...candles.map(({ high }) => high)),
          low: Math.min(...candles.map(({ low }) => low)),
        }
  )

/**
 * One stock code's day by one investor type, summed over its brokers from
 * the day's broker totals: regular-board trades and auction matches, never
 * negotiated crossings. Values are in rupiah.
 */
export interface CodeTotal {
  readonly code: StockCode
  readonly investorType: InvestorType
  readonly buyValue: number
  readonly sellValue: number
}

/** One code's foreign net, for Foreign flow's lists. */
const CodeForeignNet = Schema.Struct({ code: StockCode, net: Schema.Number })
export type CodeForeignNet = typeof CodeForeignNet.Type

/**
 * Foreign flow: foreign investors' buy, sell and net value in rupiah over the
 * whole market; the Foreign share, a fraction, none when nothing traded; the
 * codes with the largest net buys and net sells; and the foreign net of each
 * code the page's other lists hold, a code with no foreign trade left out.
 */
const ForeignFlow = Schema.Struct({
  buy: Schema.Number,
  sell: Schema.Number,
  net: Schema.Number,
  share: Schema.optionalKey(Schema.Number),
  netBuys: Schema.Array(CodeForeignNet),
  netSells: Schema.Array(CodeForeignNet),
  nets: Schema.Record(StockCode, Schema.Number),
})
export type ForeignFlow = typeof ForeignFlow.Type

// Larger `by` first, ties by code A–Z.
const largest = (
  nets: ReadonlyArray<CodeForeignNet>,
  by: (row: CodeForeignNet) => number
) =>
  topRows(
    nets.filter((row) => by(row) > 0),
    by,
    ({ code }) => code
  )

/**
 * Foreign flow over one day's code totals, with the foreign net of each of
 * `others`, the codes the page's other lists hold.
 */
export const foreignFlowOf = Effect.fnUntraced(function* (
  totals: ReadonlyArray<CodeTotal>,
  others: ReadonlySet<StockCode>
) {
  const flows: Array<CodeForeignNet> = []
  const nets: Record<StockCode, number> = {}
  let buy = 0
  let sell = 0
  let traded = 0
  for (const { code, investorType, buyValue, sellValue } of totals) {
    traded += buyValue + sellValue
    if (investorType !== "F") continue
    buy += buyValue
    sell += sellValue
    const net = buyValue - sellValue
    flows.push({ code, net })
    if (others.has(code)) nets[code] = net
  }
  return {
    buy,
    sell,
    net: buy - sell,
    ...(traded === 0 ? {} : { share: (buy + sell) / traded }),
    netBuys: yield* largest(flows, ({ net }) => net),
    netSells: yield* largest(flows, ({ net }) => -net),
    nets,
  } satisfies ForeignFlow
})

// How many codes the day in words may name behind the market's foreign net.
const MOST_NAMED = 3

/**
 * The fewest codes, `MOST_NAMED` at most, that together make over half of
 * the market's foreign net, largest first on the market's own side; none
 * when it takes more codes than that.
 */
export const foreignLeadersOf = ({
  net,
  netBuys,
  netSells,
}: Pick<ForeignFlow, "net" | "netBuys" | "netSells">) =>
  Effect.sync((): ReadonlyArray<StockCode> => {
    const rows = (net < 0 ? netSells : netBuys).slice(0, MOST_NAMED)
    let sum = 0
    for (const [at, row] of rows.entries()) {
      sum += row.net
      if (Math.abs(sum) > Math.abs(net) / 2)
        return rows.slice(0, at + 1).map(({ code }) => code)
    }
    return []
  })

/**
 * One broker code's day by one investor type, summed over every stock code
 * in the day's broker totals. Values are in rupiah.
 */
export interface BrokerDayTotal {
  readonly broker: BrokerCode
  readonly investorType: InvestorType
  readonly buyValue: number
  readonly sellValue: number
}

/** A figure's domestic and foreign parts, in rupiah. */
const DomesticForeign = Schema.Struct({
  domestic: Schema.Number,
  foreign: Schema.Number,
})
export type DomesticForeign = typeof DomesticForeign.Type

/** One of Top brokers: its buy, sell and net, each split into D and F. */
const TopBroker = Schema.Struct({
  broker: BrokerCode,
  buy: DomesticForeign,
  sell: DomesticForeign,
  net: DomesticForeign,
})
export type TopBroker = typeof TopBroker.Type

// `split` with `value` added to its `investorType` part.
const adding = (
  split: DomesticForeign,
  investorType: InvestorType,
  value: number
) =>
  Effect.succeed<DomesticForeign>(
    investorType === "D"
      ? { ...split, domestic: split.domestic + value }
      : { ...split, foreign: split.foreign + value }
  )

/**
 * Top brokers: the broker codes with the most value bought plus sold
 * over the day, ties by code A to Z.
 */
export const topBrokersOf = Effect.fnUntraced(function* (
  totals: ReadonlyArray<BrokerDayTotal>
) {
  const none: DomesticForeign = { domestic: 0, foreign: 0 }
  const brokers = new Map<BrokerCode, TopBroker>()
  for (const { broker, investorType, buyValue, sellValue } of totals) {
    const row = brokers.get(broker) ?? {
      broker,
      buy: none,
      sell: none,
      net: none,
    }
    brokers.set(broker, {
      broker,
      buy: yield* adding(row.buy, investorType, buyValue),
      sell: yield* adding(row.sell, investorType, sellValue),
      net: yield* adding(row.net, investorType, buyValue - sellValue),
    })
  }
  return yield* topRows(
    [...brokers.values()],
    ({ buy, sell }) =>
      buy.domestic + buy.foreign + sell.domestic + sell.foreign,
    ({ broker }) => broker
  )
})

/**
 * One part's state, on its own: ready with its figures, building (the
 * figures come later, as broker totals do after the seal), or unavailable
 * for this day. Built once a part at module scope, as a Layer is, so it
 * returns the Schema itself, not an Effect of it.
 */
const Part = <S extends Schema.Top>(value: S) =>
  Schema.Union([
    Schema.Struct({ state: Schema.Literal("ready"), value }),
    Schema.Struct({ state: Schema.Literal("building") }),
    Schema.Struct({ state: Schema.Literal("unavailable") }),
  ])
export type Part<A> = ReturnType<typeof Part<Schema.Codec<A>>>["Type"]

/** Every part of the page, each in its own state. */
const SummaryParts = Schema.Struct({
  ihsg: Part(IhsgClose),
  breadth: Part(BreadthCounts),
  gainersAndLosers: Part(GainersAndLosers),
  mostActive: Part(MostActive),
  sectors: Part(Schema.Array(SectorChange)),
  foreignFlow: Part(ForeignFlow),
  topBrokers: Part(Schema.Array(TopBroker)),
})
export type SummaryParts = typeof SummaryParts.Type

// IHSG's move in words: its change to two decimals, or its close when the
// day before kept none.
const ihsgWords = Effect.fnUntraced(function* ({
  close,
  changePercent: moved,
}: IhsgClose) {
  if (moved === undefined) return `IHSG closed at ${yield* price(close)}`
  const size = yield* changePercent(moved)
  if (size === "0.00%") return "IHSG closed flat"
  return `IHSG ${moved > 0 ? "rose" : "fell"} ${size}`
})

// The market's foreign net in words, with the codes behind most of it.
const foreignWords = Effect.fnUntraced(function* (flow: ForeignFlow) {
  if (flow.net === 0) return "Foreign investors bought as much as they sold."
  const leaders = yield* foreignLeadersOf(flow)
  const led = leaders.length === 0 ? "" : `, led by ${yield* listed(leaders)}`
  return `Foreign investors net ${flow.net > 0 ? "bought" : "sold"} ${yield* rupiahShort(flow.net)}${led}.`
})

/**
 * The day in words, from its figures alone: IHSG's move, the value traded
 * and Breadth, then the market's foreign net once broker totals are built.
 */
export const dayInWords = Effect.fnUntraced(function* (
  totalValue: number,
  {
    ihsg,
    breadth,
    foreignFlow,
  }: Pick<SummaryParts, "ihsg" | "breadth" | "foreignFlow">
) {
  const traded = `${yield* rupiahShort(totalValue)} traded`
  const move =
    ihsg.state === "ready"
      ? `${yield* ihsgWords(ihsg.value)} on ${traded}`
      : traded
  const counts =
    breadth.state === "ready"
      ? `, with ${yield* count(breadth.value.up, "code", "codes")} up and ${breadth.value.down} down`
      : ""
  const sentences = [`${move}${counts}.`]
  if (foreignFlow.state === "ready")
    sentences.push(yield* foreignWords(foreignFlow.value))
  return sentences.join(" ")
})

/**
 * The page's read: the latest day with a Day close and its parts, or none
 * before the first seal that wrote one. `todayPending` marks a day shown
 * while today's summary is still to come after its seal. `refreshIn` is
 * the ms until 17:01 WIB, when the page reads again.
 */
const MarketSummary = Schema.Union([
  Schema.TaggedStruct("NoDayClose", { refreshIn: Schema.Number }),
  Schema.TaggedStruct("Day", {
    day: WibDate,
    /** Every code's value over every board, in rupiah. */
    totalValue: Schema.Number,
    todayPending: Schema.Boolean,
    refreshIn: Schema.Number,
    parts: SummaryParts,
  }),
])
export type MarketSummary = typeof MarketSummary.Type
