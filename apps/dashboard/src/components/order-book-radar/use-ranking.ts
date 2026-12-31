import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"

import type { BookReadingsStore } from "@/components/market-live/book-readings-store"
import { scan, type RadarSettings, type Scan } from "@/lib/order-book-radar"

import type { FiguresStore } from "./figures-store"
import type { RadarEventsStore } from "./radar-events-store"

// The order re-sorts every 5 s and holds while the pointer is on
// the halves; readings show live in between. The user's own changes
// (settings, watchlist) re-sort at once, as does each second with nothing
// ranked; the board list landing waits. See spec apinrdw/kumora#517, "The
// scanner".
const RESORT_MS = 5_000

interface Inputs {
  readonly readings: BookReadingsStore
  readonly figures: FiguresStore
  readonly events: RadarEventsStore
  readonly settings: RadarSettings
  readonly board: ReadonlySet<StockCode>
  readonly watchlist: ReadonlySet<StockCode>
  readonly clockOffset: RefObject<number>
}

interface Ranking {
  readonly scan: Scan
  // On the browser's clock.
  readonly at: number
  // The settings and watchlist it ranked with.
  readonly basis: object
}

const rank = Effect.fnUntraced(function* (
  inputs: Inputs,
  basis: object,
  at: number
) {
  const now = at + inputs.clockOffset.current
  const ranked: Ranking = {
    scan: yield* scan(
      {
        readings: inputs.readings.all(),
        figures: inputs.figures.all(),
        board: inputs.board,
        watchlist: inputs.watchlist,
        events: inputs.events.byCode(now),
        now,
      },
      inputs.settings
    ),
    at,
    basis,
  }
  return ranked
})

const isEmpty = ({ scan: { bid, offer, limits } }: Ranking) =>
  Effect.succeed(bid.length + offer.length + limits.length === 0)

// The halves' order, held between re-sorts, and the second's clock on the
// market's. Its effects stop while a tab covers the Sonar (`Activity` in
// ocean-layout.tsx), and run again before the browser paints it shown: it then
// ranks afresh, held order or not, so no old figure shows.
export function useRanking(inputs: Inputs & { readonly hovering: boolean }) {
  const { settings, watchlist, hovering } = inputs
  const basis = useMemo(() => ({ settings, watchlist }), [settings, watchlist])
  // The ranking on screen: the second's tick holds it, so a ranking made
  // between ticks (the first, or one at new settings) is the one held.
  const shown = useRef<Ranking | undefined>(undefined)
  const latest = useRef({ inputs, basis, hovering })
  useLayoutEffect(() => {
    latest.current = { inputs, basis, hovering }
  })
  const [tick, setTick] = useState<{
    readonly now: number
    readonly ranking: Ranking | undefined
  }>(() => ({ now: Date.now(), ranking: undefined }))
  useLayoutEffect(() => {
    const { inputs: from, basis: by } = latest.current
    const start = Date.now()
    setTick({ now: start, ranking: Effect.runSync(rank(from, by, start)) })
    const timer = setInterval(() => {
      const now = Date.now()
      const held = latest.current
      setTick(({ ranking }) => {
        const onScreen = [ranking, shown.current].find(
          (each) => each?.basis === held.basis
        )
        return {
          now,
          ranking:
            onScreen === undefined ||
            Effect.runSync(isEmpty(onScreen)) ||
            (!held.hovering && now - onScreen.at >= RESORT_MS)
              ? Effect.runSync(rank(held.inputs, held.basis, now))
              : onScreen,
        }
      })
    }, 1000)
    return () => clearInterval(timer)
  }, [])
  // Ranked at once with new settings, until the next second keeps it.
  const { now } = tick
  const held = tick.ranking?.basis === basis ? tick.ranking : undefined
  const fresh = useMemo(
    () =>
      held === undefined ? Effect.runSync(rank(inputs, basis, now)) : undefined,
    [held, inputs, basis, now]
  )
  const ranking = held ?? fresh!
  useLayoutEffect(() => {
    shown.current = ranking
  })
  return {
    scan: ranking.scan,
    marketNow: now + inputs.clockOffset.current,
    resortsIn: Math.max(0, Math.ceil((RESORT_MS - (now - ranking.at)) / 1000)),
  }
}

// The rows' book and order flow events as of now, shown live between
// re-sorts, and the codes the events feed lists: the halves' and those at a
// limit.
export function useScannerCodes(
  store: RadarEventsStore,
  scanned: Scan,
  marketNow: number
) {
  const events = useMemo(() => store.byCode(marketNow), [store, marketNow])
  const codes = useMemo(
    () =>
      new Set([
        ...scanned.bid,
        ...scanned.offer,
        ...scanned.limits.map(({ code }) => code),
      ]),
    [scanned]
  )
  return { events, codes }
}
