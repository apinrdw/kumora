// Market Summary (spec apinrdw/kumora#1045): the latest sealed trading day,
// summed up part by part. Each part is one pure function of the day's Day
// close (and, for the parts that read them, its broker totals).
import {
  UNCLASSIFIED,
  WibDate,
  isTradingDay,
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
  readonly sectors: Part<ReadonlyArray<SectorChange>>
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
