// The day profiles' arithmetic (spec apinrdw/kumora#1210, "Figures" and
// "Columns"), apart from Lightweight Charts: the trading day so far added up by
// price, and the rows a column of the candle chart draws of it.
import type { Footprint } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { IDX_BANDS, idxTick } from "./footprint"

// One price of the trading day so far: every lot it traded, auction matches
// included, as the footprint's Vol counts them.
export interface ProfileRow {
  readonly price: number
  readonly lots: number
}

// The day's rows up to and including `lastMinute` (epoch ms), ascending by
// price: a price with no lots has none.
export const dayProfiles = (
  footprints: ReadonlyArray<Footprint>,
  lastMinute: number
) =>
  Effect.sync((): ReadonlyArray<ProfileRow> => {
    const byPrice = new Map<number, number>()
    for (const { minute, cells } of footprints) {
      if (DateTime.toEpochMillis(minute) > lastMinute) continue
      for (const { price, sell, buy, none } of cells) {
        const lots = sell + buy + none
        if (lots > 0) byPrice.set(price, (byPrice.get(price) ?? 0) + lots)
      }
    }
    return [...byPrice]
      .map(([price, lots]) => ({ price, lots }))
      .sort((a, b) => a.price - b.price)
  })

// The least a drawn row's height, in px: a thinner tick shares its row with
// its neighbours.
const ROW_LEAST_PX = 3

// One drawn row: a price, or neighbouring ones merged, `price` the lowest it
// can hold. It spans the prices `bottom` to `top`, half a tick past its ends.
interface ProfileGroup {
  readonly price: number
  readonly bottom: number
  readonly top: number
  readonly lots: number
}

// The group of `price` when a rupiah is `pxPerPrice` px tall. Groups count
// from their price band's lowest price, not from the day's, so a new low moves
// none; a band's last group takes the ticks too few to fill one of their own.
const groupOf = Effect.fnUntraced(function* (
  price: number,
  pxPerPrice: number
) {
  const tick = yield* idxTick(price)
  // The tolerance keeps a tick of exactly 3 px, give or take a rounding error,
  // a row of its own.
  const size = Math.max(1, Math.ceil(ROW_LEAST_PX / (tick * pxPerPrice) - 1e-6))
  const from = IDX_BANDS.filter((band) => price >= band.from).at(-1)?.from ?? 0
  const end =
    IDX_BANDS.find((band) => band.from > price)?.from ??
    Number.POSITIVE_INFINITY
  const last = Math.max(0, Math.floor((end - from) / tick / size) - 1)
  const index = Math.min(last, Math.floor((price - from) / tick / size))
  const low = from + index * size * tick
  const next = index === last ? end : low + size * tick
  return { price: low, bottom: low - tick / 2, top: next - tick / 2 }
})

// The rows drawn when a rupiah is `pxPerPrice` px tall, ascending, each the
// smallest group of ticks at least 3 px tall, and the most lots one holds
// over the whole day, the length of a full bar.
export const profileGroups = Effect.fnUntraced(function* (
  rows: ReadonlyArray<ProfileRow>,
  pxPerPrice: number
) {
  const groups: Array<ProfileGroup> = []
  for (const { price, lots } of rows) {
    const group = yield* groupOf(price, pxPerPrice)
    const held = groups.at(-1)
    if (held?.price === group.price)
      groups[groups.length - 1] = { ...held, lots: held.lots + lots }
    else groups.push({ ...group, lots })
  }
  return { groups, most: Math.max(0, ...groups.map((group) => group.lots)) }
})

// A column's width on a plot `plot` px wide: three take 36% of it.
export const columnPx = (plot: number) =>
  Effect.succeed(Math.round(Math.min(150, Math.max(38, plot * 0.12))))
