import { clientRuntime } from "@workspace/client"
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useMemo, useSyncExternalStore } from "react"

import { parseMarketLiveSearch } from "@/lib/market-live-search"
import { jsonText, makeStoredValue } from "@/lib/stored-value"

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
//
// apps/e2e/support/watchlist.ts repeats it (`WATCHLIST_KEY`).
const KEY = "kumora:market-live:watchlist"

const NONE: ReadonlyArray<StockCode> = []

// The stored list, its codes parsed as the URL's are: anything else dropped.
const parse = Effect.fnUntraced(function* (raw: string | null) {
  const stored = yield* Effect.try((): unknown => JSON.parse(raw ?? "[]")).pipe(
    Effect.orElseSucceed(() => NONE)
  )
  if (!Array.isArray(stored)) return NONE
  const codes: Array<StockCode> = []
  for (const entry of stored) {
    const { code } = yield* parseMarketLiveSearch({ code: entry })
    if (code !== undefined) codes.push(code)
  }
  return [...new Set(codes)]
})

// Storage blocked reads as no list.
const { subscribe, snapshot, write } = Effect.runSync(
  makeStoredValue({ key: KEY, parse, serialize: jsonText })
)

// Market Ocean's pinned codes, in the order pinned. A pin lives only while its
// code is on the watchlist: `remove` drops it, wherever the code is removed.
const pins = Effect.runSync(
  makeStoredValue({
    key: "kumora:market-ocean:pinned-codes",
    parse,
    serialize: jsonText,
  })
)

// The viewer's watchlist codes, in the order added, and its two changes. The
// server render has none.
export function useWatchlist() {
  const codes = useSyncExternalStore(subscribe, snapshot, () => NONE)
  const add = useCallback((code: StockCode) => {
    const held = snapshot()
    if (!held.includes(code)) clientRuntime.runSync(write([...held, code]))
  }, [])
  const remove = useCallback((code: StockCode) => {
    clientRuntime.runSync(write(snapshot().filter((held) => held !== code)))
    const pinned = pins.snapshot()
    if (pinned.includes(code))
      clientRuntime.runSync(pins.write(pinned.filter((held) => held !== code)))
  }, [])
  return { codes, add, remove }
}

// The viewer's pinned codes among `codes`, the watchlist, and the change that
// pins a code or unpins it. A code off the watchlist reads as unpinned.
export function useWatchlistPins(codes: ReadonlyArray<StockCode>) {
  const stored = useSyncExternalStore(pins.subscribe, pins.snapshot, () => NONE)
  const pinned = useMemo(
    () => stored.filter((code) => codes.includes(code)),
    [stored, codes]
  )
  const toggle = useCallback((code: StockCode) => {
    const held = pins.snapshot()
    clientRuntime.runSync(
      pins.write(
        held.includes(code)
          ? held.filter((pinnedCode) => pinnedCode !== code)
          : [...held, code]
      )
    )
  }, [])
  return { pinned, toggle }
}
