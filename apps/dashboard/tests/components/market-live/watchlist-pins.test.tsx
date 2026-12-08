// @vitest-environment happy-dom
// Market Ocean's pinned codes beside the watchlist they pin: a pin lives only
// while its code is on the watchlist.
import { StockCode } from "@workspace/relay"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, expect, test } from "vitest"

import {
  useWatchlist,
  useWatchlistPins,
} from "@/components/market-live/use-watchlist"

// React's `act` warns outside a test environment that declares itself.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const BBCA = StockCode.make("BBCA")
const TLKM = StockCode.make("TLKM")

let root: Root | undefined

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  window.localStorage.clear()
})

// Mounts both hooks and hands back what they last returned.
const mounted = () => {
  const seen: {
    watchlist?: ReturnType<typeof useWatchlist>
    pins?: ReturnType<typeof useWatchlistPins>
  } = {}
  function Probe() {
    seen.watchlist = useWatchlist()
    seen.pins = useWatchlistPins(seen.watchlist.codes)
    return null
  }
  root = createRoot(document.body.appendChild(document.createElement("div")))
  act(() => root!.render(<Probe />))
  return () => ({ watchlist: seen.watchlist!, pins: seen.pins! })
}

test("a pin toggles, and goes with its code when the code leaves the watchlist", () => {
  const now = mounted()
  act(() => now().watchlist.add(BBCA))
  act(() => now().watchlist.add(TLKM))
  act(() => now().pins.toggle(TLKM))
  act(() => now().pins.toggle(BBCA))
  expect(now().pins.pinned).toEqual([TLKM, BBCA])
  act(() => now().pins.toggle(BBCA))
  expect(now().pins.pinned).toEqual([TLKM])

  act(() => now().watchlist.remove(TLKM))
  expect(now().pins.pinned).toEqual([])
  // Back on the watchlist, it starts unpinned.
  act(() => now().watchlist.add(TLKM))
  expect(now().pins.pinned).toEqual([])
})

test("a stored pin of a code off the watchlist reads as unpinned", () => {
  window.localStorage.setItem(
    "kumora:market-ocean:pinned-codes",
    JSON.stringify(["TLKM"])
  )
  window.localStorage.setItem(
    "kumora:market-live:watchlist",
    JSON.stringify(["BBCA"])
  )
  const now = mounted()
  expect(now().watchlist.codes).toEqual([BBCA])
  expect(now().pins.pinned).toEqual([])
})
