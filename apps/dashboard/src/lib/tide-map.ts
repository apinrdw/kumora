// Investor Tides' tide map and strip scale: where each stock's tile sits in
// the map's box, and how tall each period's bars stand.
import { Effect } from "effect"

interface Tile<A> {
  readonly item: A
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  // Whether its area was capped below its size.
  readonly capped: boolean
}

// How many times the next stock's size a tile may take. One block deal can
// be a hundred times the rest of a day's tides; uncapped, its tile leaves the
// others a sliver.
const CAP = 2

interface Sized<A> {
  readonly item: A
  readonly area: number
  readonly capped: boolean
}

// The worst aspect ratio of `row` laid along a side of length `side`.
const worst = <A>(row: ReadonlyArray<Sized<A>>, side: number) => {
  const sum = row.reduce((acc, { area }) => acc + area, 0)
  const areas = row.map(({ area }) => area)
  const most = Math.max(...areas)
  const least = Math.min(...areas)
  return Math.max(
    (side * side * most) / (sum * sum),
    (sum * sum) / (side * side * least)
  )
}

/**
 * Squarified tiles of `items` filling `width` × `height`, each sized by
 * `size` (made positive), largest first; a size over CAP times the next
 * one's is drawn at that and marked capped. Items of no size are left out.
 */
export const tideMap = <A>(
  items: ReadonlyArray<A>,
  size: (item: A) => number,
  width: number,
  height: number
) =>
  Effect.sync(() => {
    const sized = items
      .map((item) => ({ item, size: Math.abs(size(item)) }))
      .filter(({ size: each }) => each > 0)
      .sort((a, b) => b.size - a.size)
    const next = sized[1]?.size
    const cap = next === undefined ? Infinity : next * CAP
    const drawn = sized.map(({ item, size: each }) => ({
      item,
      size: Math.min(each, cap),
      capped: each > cap,
    }))
    const total = drawn.reduce((sum, { size: each }) => sum + each, 0)
    const tiles: Array<Tile<A>> = []
    if (total === 0 || width <= 0 || height <= 0) return tiles
    let rest: Array<Sized<A>> = drawn.map(({ item, size: each, capped }) => ({
      item,
      area: (each / total) * width * height,
      capped,
    }))
    let box = { x: 0, y: 0, width, height }
    const lay = (row: ReadonlyArray<Sized<A>>) => {
      const sum = row.reduce((acc, { area }) => acc + area, 0)
      if (box.width >= box.height) {
        const column = sum / box.height
        let y = box.y
        for (const { item, area, capped } of row) {
          const tall = area / column
          tiles.push({ item, x: box.x, y, width: column, height: tall, capped })
          y += tall
        }
        box = { ...box, x: box.x + column, width: box.width - column }
      } else {
        const band = sum / box.width
        let x = box.x
        for (const { item, area, capped } of row) {
          const wide = area / band
          tiles.push({ item, x, y: box.y, width: wide, height: band, capped })
          x += wide
        }
        box = { ...box, y: box.y + band, height: box.height - band }
      }
    }
    let row: Array<Sized<A>> = []
    while (rest.length > 0) {
      const [first, ...others] = rest
      if (first === undefined) break
      const side = Math.min(box.width, box.height)
      const longer = [...row, first]
      if (row.length === 0 || worst(row, side) >= worst(longer, side)) {
        row = longer
        rest = others
      } else {
        lay(row)
        row = []
      }
    }
    if (row.length > 0) lay(row)
    return tiles
  })

/**
 * The value a strip's bars reach full height at: two and a half times the
 * 80th percentile of `values` (made positive), at most their largest. A
 * block-deal period's bar runs past it, clipped, instead of flattening the
 * rest.
 */
export const stripScale = (values: ReadonlyArray<number>) =>
  Effect.sync(() => {
    const sorted = values
      .map(Math.abs)
      .filter((value) => value > 0)
      .sort((a, b) => a - b)
    const largest = sorted.at(-1)
    if (largest === undefined) return 1
    const typical = sorted[Math.floor(sorted.length * 0.8)] ?? largest
    return Math.min(largest, typical * 2.5)
  })
