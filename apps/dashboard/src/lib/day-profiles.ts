// The day profiles' arithmetic (spec apinrdw/kumora#1210, "Figures" and
// "Columns"), apart from Lightweight Charts: the trading day so far added up by
// price, and the rows a column of the candle chart draws of it.
import {
  MINUTE_MS,
  marketPhases,
  wibDateAt,
  type Footprint,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { IDX_BANDS } from "./footprint"

// One price of the trading day so far: every lot it traded, auction matches
// included, as the footprint's Vol counts them; its buy and sell lots and its
// Delta, only of the lots with an aggressor side; and the periods it traded in,
// whose count is its TPO.
export interface ProfileRow {
  readonly price: number
  readonly lots: number
  readonly buy: number
  readonly sell: number
  readonly delta: number
  readonly periods: ReadonlySet<number>
}

// How long one TPO block is, in minutes.
export const BLOCK_MINUTES = [5, 15, 30] as const
export type BlockMinutes = (typeof BLOCK_MINUTES)[number]

// Which period of `block` minutes a minute (epoch ms) is in, on the trading day
// of `first`: none outside sessions 1 and 2.
const periodOn = Effect.fnUntraced(function* (
  first: DateTime.Utc,
  block: BlockMinutes
) {
  const phases = yield* marketPhases(yield* wibDateAt(first)).pipe(
    Effect.catchTag("ScheduleYearMissing", () => Effect.succeed([]))
  )
  const sessions = phases
    .filter(({ phase }) => phase === "session-1" || phase === "session-2")
    .map(({ from, to }) => ({
      from: DateTime.toEpochMillis(from),
      to: DateTime.toEpochMillis(to),
      // Session 1 closes on its last minute's first second, too short to open
      // a period: that minute counts with the whole one before it.
      lastWhole:
        (Math.floor(DateTime.toEpochMillis(to) / MINUTE_MS) - 1) * MINUTE_MS,
    }))
  return (minute: number) => {
    const session = sessions.find(
      ({ from, to }) => minute >= from && minute < to
    )
    // WIB is whole hours from UTC, so these periods start on its clock.
    return session === undefined
      ? undefined
      : Math.floor(Math.min(minute, session.lastWhole) / (block * MINUTE_MS))
  }
})

// The day's rows up to and including `lastMinute` (epoch ms), ascending by
// price, with TPO blocks of `block` minutes: a price with no lots has none.
export const dayProfiles = Effect.fnUntraced(function* (
  footprints: ReadonlyArray<Footprint>,
  lastMinute: number,
  block: BlockMinutes
) {
  const [first] = footprints
  if (first === undefined) return []
  const periodOf = yield* periodOn(first.minute, block)
  const byPrice = new Map<
    number,
    {
      price: number
      lots: number
      buy: number
      sell: number
      delta: number
      periods: Set<number>
    }
  >()
  for (const footprint of footprints) {
    const minute = DateTime.toEpochMillis(footprint.minute)
    if (minute > lastMinute) continue
    const period = periodOf(minute)
    for (const { price, sell, buy, none } of footprint.cells) {
      const lots = sell + buy + none
      if (lots === 0) continue
      const row = byPrice.get(price) ?? {
        price,
        lots: 0,
        buy: 0,
        sell: 0,
        delta: 0,
        periods: new Set(),
      }
      row.lots += lots
      row.buy += buy
      row.sell += sell
      row.delta += buy - sell
      if (period !== undefined) row.periods.add(period)
      byPrice.set(price, row)
    }
  }
  const rows: ReadonlyArray<ProfileRow> = [...byPrice.values()].sort(
    (a, b) => a.price - b.price
  )
  return rows
})

// How much of the day's lots the value area holds, in tenths.
const VALUE_AREA_TENTHS = 7

// The day's figures: its lots, its POC, its value area's two prices, `low` to
// `high`, and the most blocks one price has.
export interface DayFigures {
  readonly lots: number
  readonly poc: number
  readonly low: number
  readonly high: number
  readonly mostTpos: number
}

// The figures of `rows`, ascending by price; none before the first lot. The
// POC has the most lots; of several, the one nearest the middle of the day's
// range, then the lower. The value area grows from it by the next two traded
// prices above or below, whichever pair has more lots, the upper on a tie,
// until it holds 70% of the day's.
export const dayFigures = (rows: ReadonlyArray<ProfileRow>) =>
  Effect.sync((): DayFigures | undefined => {
    const [first, last] = [rows[0], rows.at(-1)]
    if (first === undefined || last === undefined) return undefined
    const middle = (first.price + last.price) / 2
    const off = (row: ProfileRow) => Math.abs(row.price - middle)
    let poc = 0
    rows.forEach((row, index) => {
      const held = rows[poc]!
      if (
        row.lots > held.lots ||
        (row.lots === held.lots && off(row) < off(held))
      )
        poc = index
    })
    const lotsOf = (from: number, to: number) =>
      rows.slice(Math.max(0, from), to).reduce((sum, row) => sum + row.lots, 0)
    const lots = lotsOf(0, rows.length)
    let [low, high] = [poc, poc]
    while (lotsOf(low, high + 1) * 10 < lots * VALUE_AREA_TENTHS) {
      if (lotsOf(high + 1, high + 3) >= lotsOf(low - 2, low))
        high = Math.min(rows.length - 1, high + 2)
      else low = Math.max(0, low - 2)
    }
    return {
      lots,
      poc: rows[poc]!.price,
      low: rows[low]!.price,
      high: rows[high]!.price,
      mostTpos: Math.max(...rows.map(({ periods }) => periods.size)),
    }
  })

// The price a viewer points at, and what it traded over the day so far: none
// for a price nothing traded at.
export interface PointedFigures {
  readonly price: number
  readonly traded:
    | {
        readonly lots: number
        readonly buy: number
        readonly sell: number
        readonly delta: number
        readonly tpos: number
      }
    | undefined
}

export const pointedFigures = (
  rows: ReadonlyArray<ProfileRow>,
  price: number
) =>
  Effect.sync((): PointedFigures => {
    const row = rows.find((each) => each.price === price)
    if (row === undefined) return { price, traded: undefined }
    const { lots, buy, sell, delta, periods } = row
    return { price, traded: { lots, buy, sell, delta, tpos: periods.size } }
  })

// The least height, in px, of the ticks a drawn row merges: thinner ones share
// a row with their neighbours. A price band's first row can be drawn less tall
// (`ticksPerRow`).
const ROW_LEAST_PX = 3

// Where a drawn row is: the prices `price` to `highest` are the ones it can
// hold, and it is drawn from `bottom` to `top`, halfway to the next price past
// each.
interface RowSpan {
  readonly price: number
  readonly highest: number
  readonly bottom: number
  readonly top: number
}

// One drawn row: a price, or neighbouring ones merged. A period any of its
// prices traded in is one of its periods.
interface ProfileGroup
  extends RowSpan, Omit<ProfileRow, "price" | "buy" | "sell"> {}

// How many ticks each price band's rows merge when a rupiah is `pxPerPrice` px
// tall, in IDX_BANDS' order: the smallest group at least 3 px tall, or 2.1 px
// for a band's first row, which starts nearer its lowest price. Between two
// zooms with the same, the rows drawn are the same.
export const ticksPerRow = (pxPerPrice: number) =>
  Effect.succeed(
    IDX_BANDS.map(({ tick }) =>
      // The tolerance keeps a tick of exactly 3 px, give or take a rounding
      // error, a row of its own.
      Math.max(1, Math.ceil(ROW_LEAST_PX / (tick * pxPerPrice) - 1e-6))
    )
  )

// The drawn row `price` is in, traded or not, of `ticks` (`ticksPerRow`). Rows
// count from their price band's lowest price, not from the day's, so a new low
// moves none; a band's last group takes the ticks too few to fill one of their
// own. The price under a band's lowest is a tick of the band below away, so its
// first row starts half of that one under it, where the row below ends.
export const drawnRowAt = (price: number, ticks: ReadonlyArray<number>) =>
  Effect.sync((): RowSpan => {
    const above = IDX_BANDS.findIndex((each) => each.from > price)
    const band = (above === -1 ? IDX_BANDS.length : above) - 1
    const { from, tick } = IDX_BANDS[band]!
    const size = ticks[band]!
    const end = IDX_BANDS[band + 1]?.from ?? Number.POSITIVE_INFINITY
    const last = Math.max(0, Math.floor((end - from) / tick / size) - 1)
    const index = Math.min(last, Math.floor((price - from) / tick / size))
    const low = from + index * size * tick
    const next = index === last ? end : low + size * tick
    const down = index === 0 ? (IDX_BANDS[band - 1]?.tick ?? tick) : tick
    return {
      price: low,
      highest: next - tick,
      bottom: low - down / 2,
      top: next - tick / 2,
    }
  })

// The rows drawn with `ticks` (`ticksPerRow`) to a row, ascending, and the most
// lots, Delta either way and periods one holds over the whole day, the length
// of a full bar.
export const profileGroups = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ProfileRow>,
  ticks: ReadonlyArray<number>
) {
  const groups: Array<ProfileGroup> = []
  for (const row of rows) {
    const group = yield* drawnRowAt(row.price, ticks)
    const held = groups.at(-1)
    if (held?.price === group.price)
      groups[groups.length - 1] = {
        ...group,
        lots: held.lots + row.lots,
        delta: held.delta + row.delta,
        periods: new Set([...held.periods, ...row.periods]),
      }
    else {
      const { lots, delta, periods } = row
      groups.push({ ...group, lots, delta, periods })
    }
  }
  return {
    groups,
    most: Math.max(0, ...groups.map(({ lots }) => lots)),
    mostDelta: Math.max(0, ...groups.map(({ delta }) => Math.abs(delta))),
    mostPeriods: Math.max(0, ...groups.map(({ periods }) => periods.size)),
  }
})

// Whether a drawn row holds a price of the value area: always, before the
// day's first lot.
export const inValueArea = (
  row: Pick<RowSpan, "price" | "highest">,
  figures: DayFigures | undefined
) =>
  Effect.succeed(
    figures === undefined ||
      (row.highest >= figures.low && row.price <= figures.high)
  )

// The columns, in their order beside the candles.
export const PROFILE_COLUMNS = ["volume", "delta", "tpo"] as const
export type ProfileColumn = (typeof PROFILE_COLUMNS)[number]

// Each one's name, over the column and on its toggle.
export const COLUMN_NAME: Record<ProfileColumn, string> = {
  volume: "Volume",
  delta: "Delta",
  tpo: "TPO",
}

// The columns the viewer turned on or off. One not there was never touched.
export type ChosenColumns = {
  readonly [Column in ProfileColumn]?: boolean | undefined
}

// The narrowest plot, in px and before any column, that a column never touched
// shows on: below it the candles need its whole width.
const PLOT_LEAST_PX = 480

// The columns a plot `plot` px wide shows.
export const shownColumns = (chosen: ChosenColumns, plot: number) =>
  Effect.succeed(
    PROFILE_COLUMNS.filter((column) => chosen[column] ?? plot >= PLOT_LEAST_PX)
  )

// A column's width on a plot `plot` px wide: three take 36% of it.
export const columnPx = (plot: number) =>
  Effect.succeed(Math.round(Math.min(150, Math.max(38, plot * 0.12))))
