// The stock under the pointer on Investor Tides' rail or list, kept outside
// React so that a move of the pointer draws only the stocks it lights and
// unlights, not the page.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"
import { useSyncExternalStore } from "react"

export const makeHoveredStock = Effect.sync(() => {
  let hovered: StockCode | undefined
  const listeners = new Set<() => void>()
  return {
    get: () => hovered,
    set: (code: StockCode | undefined) => {
      if (code === hovered) return
      hovered = code
      for (const listener of listeners) listener()
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
})

export type HoveredStock = Effect.Success<typeof makeHoveredStock>

// Whether the stock is lit: the hovered one is, or the picked one while none
// is hovered.
export const useLit = (
  hovered: HoveredStock,
  code: StockCode,
  picked: boolean
) =>
  useSyncExternalStore(
    hovered.subscribe,
    () => {
      const on = hovered.get()
      return on === undefined ? picked : on === code
    },
    () => picked
  )
