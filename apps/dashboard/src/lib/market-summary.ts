// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// summed up part by part. Each part is one pure function of the day's Day
// close (and, for the parts that read them, its broker totals).
import {
  UNCLASSIFIED,
  WibDate,
  isTradingDay,
  type BrokerCode,
  type InvestorType,
  type Sector,
  type SectorName,
  type StockCode,
} from "@workspace/relay"
import { Effect } from "effect"

/**
 * One traded stock code's Day close. Value is in rupiah and volume in lots,
 * over every board; `regularValue` is the regular board's value alone. The
 * previous close is the exchange's, absent when no frame carried it.
 */
export interface DayClose {
  readonly code: StockCode
  readonly last: number
  readonly previousClose?: number
  readonly open: number
  readonly high: number
  readonly low: number
  readonly value: number
  readonly volume: number
  readonly frequency: number
  readonly regularValue: number
}

/** Breadth's counts: codes Up, Down and Unchanged. */
export interface BreadthCounts {
  readonly up: number
  readonly down: number
  readonly unchanged: number
}

/**
 * Breadth over `closes`, under Market Ocean's rule: the last price against
 * the previous close; a code with no trade or no previous close is in no
 * group. Any set of codes: the whole market, or one sector's.
 */
export const breadthOf = (closes: ReadonlyArray<DayClose>) =>
  Effect.sync(() => {
    let up = 0
    let down = 0
    let unchanged = 0
    for (const { last, previousClose, frequency } of closes) {
      if (frequency === 0 || previousClose === undefined) continue
      if (last > previousClose) up += 1
      else if (last < previousClose) down += 1
      else unchanged += 1
    }
    return { up, down, unchanged } satisfies BreadthCounts
  })

/**
 * One sector's Sector change on the day: its codes' change % weighted by
 * each one's day value (none when no code with a previous close traded),
 * their total value, and their Breadth. Not IDX's sector index.
 */
export interface SectorChange {
  readonly sector: SectorName
  readonly change?: number
  readonly value: number
  readonly breadth: BreadthCounts
}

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
      const { previousClose } = close
      if (previousClose === undefined || previousClose === 0) continue
      weighted +=
        ((close.last - previousClose) / previousClose) * 100 * close.value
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
export interface RankedCode {
  readonly code: StockCode
  readonly last: number
  readonly changePercent?: number
  readonly value: number
  readonly volume: number
  readonly frequency: number
}

const rankedOf = ({
  code,
  last,
  previousClose,
  value,
  volume,
  frequency,
}: DayClose): RankedCode => ({
  code,
  last,
  ...(previousClose === undefined || previousClose === 0
    ? {}
    : { changePercent: ((last - previousClose) / previousClose) * 100 }),
  value,
  volume,
  frequency,
})

// The first ten of `rows` by `by`, largest first, ties by `name` A to Z.
const firstTen = <A>(
  rows: ReadonlyArray<A>,
  by: (row: A) => number,
  name: (row: A) => string
) =>
  [...rows]
    .sort(
      (a, b) =>
        by(b) - by(a) || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0)
    )
    .slice(0, 10)

// The first ten codes by `by`, ties by code A to Z.
const topTen = (
  rows: ReadonlyArray<RankedCode>,
  by: (row: RankedCode) => number
) => firstTen(rows, by, ({ code }) => code)

/** The regular-board value, in rupiah, a code needs to be a Top gainer or loser. */
export const GAINERS_FLOOR = 1e9

/** Top gainers and Top losers: ten codes each. */
export interface GainersAndLosers {
  readonly gainers: ReadonlyArray<RankedCode>
  readonly losers: ReadonlyArray<RankedCode>
}

/**
 * The ten codes that rose most and the ten that fell most by change %, ties
 * by code A to Z, among codes that traded at least `GAINERS_FLOOR` on the
 * regular board, so an illiquid code jumping on a few lots stays out.
 */
export const gainersAndLosersOf = (closes: ReadonlyArray<DayClose>) =>
  Effect.sync(() => {
    const moved = closes
      .filter(({ regularValue }) => regularValue >= GAINERS_FLOOR)
      .map(rankedOf)
    const change = (row: RankedCode) => row.changePercent ?? 0
    return {
      gainers: topTen(
        moved.filter((row) => change(row) > 0),
        change
      ),
      losers: topTen(
        moved.filter((row) => change(row) < 0),
        (row) => -change(row)
      ),
    } satisfies GainersAndLosers
  })

/** What Most active can rank by: value, volume in lots, or frequency. */
export type ActiveBy = "value" | "volume" | "frequency"

/** Most active: ten codes under each ranking. */
export type MostActive = Readonly<Record<ActiveBy, ReadonlyArray<RankedCode>>>

/**
 * The ten codes with the most value, the most volume and the most
 * frequency over every board, ties by code A to Z; a code that didn't trade
 * is in none.
 */
export const mostActiveOf = (closes: ReadonlyArray<DayClose>) =>
  Effect.sync(() => {
    const traded = closes.filter(({ frequency }) => frequency > 0).map(rankedOf)
    return {
      value: topTen(traded, (row) => row.value),
      volume: topTen(traded, (row) => row.volume),
      frequency: topTen(traded, (row) => row.frequency),
    } satisfies MostActive
  })

/** IHSG's close, and its change from the trading day before when known. */
export interface IhsgClose {
  readonly close: number
  readonly change?: number
  readonly changePercent?: number
}

const DAY_MS = 86_400_000

// The trading day before `day`, none when the schedule doesn't bake its
// year.
const tradingDayBefore = Effect.fnUntraced(function* (day: WibDate) {
  let at = Date.parse(day)
  for (;;) {
    at -= DAY_MS
    const earlier = WibDate.make(new Date(at).toISOString().slice(0, 10))
    const trading = yield* isTradingDay(earlier).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
    )
    if (trading === undefined) return undefined
    if (trading) return earlier
  }
})

/**
 * IHSG on `day`, at the close its Day close kept; its change is from the
 * close the trading day before kept, and none when that day kept none.
 * IHSG's frames carry no previous close, so nothing else gives it.
 */
export const ihsgOf = Effect.fnUntraced(function* (
  day: WibDate,
  close: number | undefined,
  before:
    | { readonly day: WibDate; readonly ihsgClose: number | undefined }
    | undefined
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

/** Foreign buy, sell and net value in rupiah: one code's, or the market's. */
export interface ForeignValues {
  readonly buy: number
  readonly sell: number
  readonly net: number
}

/** One code's foreign values, for Foreign flow's lists. */
export interface CodeForeignFlow extends ForeignValues {
  readonly code: StockCode
}

/**
 * Foreign flow: the whole market's foreign values, and the codes with the
 * ten largest net buys and the ten largest net sells.
 */
export interface ForeignFlow extends ForeignValues {
  readonly netBuys: ReadonlyArray<CodeForeignFlow>
  readonly netSells: ReadonlyArray<CodeForeignFlow>
}

// Larger `by` first, ties by code A–Z.
const largest = (
  flows: ReadonlyArray<CodeForeignFlow>,
  by: (flow: CodeForeignFlow) => number
) =>
  firstTen(
    flows.filter((flow) => by(flow) > 0),
    by,
    ({ code }) => code
  )

/** Foreign flow over one day's code totals; only the foreign rows count. */
export const foreignFlowOf = (totals: ReadonlyArray<CodeTotal>) =>
  Effect.sync(() => {
    const flows: Array<CodeForeignFlow> = []
    let buy = 0
    let sell = 0
    for (const { code, investorType, buyValue, sellValue } of totals) {
      if (investorType !== "F") continue
      buy += buyValue
      sell += sellValue
      flows.push({
        code,
        buy: buyValue,
        sell: sellValue,
        net: buyValue - sellValue,
      })
    }
    return {
      buy,
      sell,
      net: buy - sell,
      netBuys: largest(flows, ({ net }) => net),
      netSells: largest(flows, ({ net }) => -net),
    } satisfies ForeignFlow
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
export interface DomesticForeign {
  readonly domestic: number
  readonly foreign: number
}

/** One of Top brokers: its buy, sell and net, each split into D and F. */
export interface TopBroker {
  readonly broker: BrokerCode
  readonly buy: DomesticForeign
  readonly sell: DomesticForeign
  readonly net: DomesticForeign
}

const adding = (
  split: DomesticForeign,
  investorType: InvestorType,
  value: number
): DomesticForeign =>
  investorType === "D"
    ? { ...split, domestic: split.domestic + value }
    : { ...split, foreign: split.foreign + value }

const traded = ({ buy, sell }: TopBroker) =>
  buy.domestic + buy.foreign + sell.domestic + sell.foreign

/**
 * Top brokers: the ten broker codes with the most value bought plus sold
 * over the day, ties by code A to Z.
 */
export const topBrokersOf = (totals: ReadonlyArray<BrokerDayTotal>) =>
  Effect.sync(() => {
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
        buy: adding(row.buy, investorType, buyValue),
        sell: adding(row.sell, investorType, sellValue),
        net: adding(row.net, investorType, buyValue - sellValue),
      })
    }
    return firstTen([...brokers.values()], traded, ({ broker }) => broker)
  })

/**
 * One part's state, on its own: ready with its figures, building (the
 * figures come later, as broker totals do after the close), or unavailable
 * for this day.
 */
export type Part<A> =
  | { readonly state: "ready"; readonly value: A }
  | { readonly state: "building" }
  | { readonly state: "unavailable" }

/** Every part of the page, each in its own state. */
export interface SummaryParts {
  readonly ihsg: Part<IhsgClose>
  readonly breadth: Part<BreadthCounts>
  readonly gainersAndLosers: Part<GainersAndLosers>
  readonly mostActive: Part<MostActive>
  readonly sectors: Part<ReadonlyArray<SectorChange>>
  readonly foreignFlow: Part<ForeignFlow>
  readonly topBrokers: Part<ReadonlyArray<TopBroker>>
}

/**
 * The page's read: the latest day with a Day close and its parts, or none
 * before the first seal that wrote one. `todayPending` marks a day shown
 * while today's summary is still to come after its close. `refreshIn` is
 * the ms until 17:01 WIB, when the page reads again.
 */
export type MarketSummary =
  | { readonly _tag: "NoDayClose"; readonly refreshIn: number }
  | {
      readonly _tag: "Day"
      readonly day: WibDate
      readonly todayPending: boolean
      readonly refreshIn: number
      readonly parts: SummaryParts
    }
