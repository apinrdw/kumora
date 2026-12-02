// What Investor Harbor and its side panel point at, kept outside React so that
// a hover of one shows on the other and renders only the rows it marks: the
// panel tells the row's node, and the map the node it emphasises for it.
import { isFocusFromKeyboard } from "@ui-sdk/core"
import type { createTooltipController } from "@ui-sdk/react/tooltip"
import { Effect } from "effect"
import {
  createContext,
  type FocusEvent,
  type PointerEvent,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react"

type Listener = () => void

export const makePointing = Effect.sync(() => {
  let row: string | null = null
  const rowListeners = new Set<Listener>()
  let marked: string | null = null
  // By node, so that a mark renders no row but those of the two it is of.
  const markListeners = new Map<string, Set<Listener>>()
  return {
    // The node of the row hovered, else of the one focused from the keyboard.
    row: () => row,
    onRow: (listener: Listener) => {
      rowListeners.add(listener)
      return () => {
        rowListeners.delete(listener)
      }
    },
    pointAt: (id: string | null) =>
      Effect.sync(() => {
        if (id === row) return
        row = id
        for (const listener of rowListeners) listener()
      }),
    // Whether it is the node the map emphasises.
    isMarked: (id: string) => id === marked,
    onMark: (id: string, listener: Listener) => {
      const listeners = markListeners.get(id) ?? new Set()
      markListeners.set(id, listeners.add(listener))
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && markListeners.get(id) === listeners)
          markListeners.delete(id)
      }
    },
    mark: (id: string | null) =>
      Effect.sync(() => {
        if (id === marked) return
        const was = marked
        marked = id
        for (const each of [was, id])
          for (const listener of markListeners.get(each ?? "") ?? []) listener()
      }),
  }
})

export type Pointing = Effect.Success<typeof makePointing>

// None on a map with no panel (the bench's).
export const PointingContext = createContext<Pointing | undefined>(undefined)

const UNHEARD = () => undefined
const UNMARKED = () => false

// The attributes of a row of the node: `data-on` while it is marked.
export function usePoints(id: string) {
  const pointing = useContext(PointingContext)
  const marked = useSyncExternalStore(
    useCallback(
      (listener) => pointing?.onMark(id, listener) ?? UNHEARD,
      [pointing, id]
    ),
    () => pointing?.isMarked(id) ?? false,
    UNMARKED
  )
  return { "data-points": id, "data-on": marked ? "" : undefined }
}

// The text a row cuts off, a line each.
const cutOff = (row: Element) =>
  Effect.sync(() =>
    [...row.querySelectorAll("[data-cut]")]
      .filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth)
      .map(({ textContent }) => textContent)
      .join("\n")
  )

type CutTooltip = ReturnType<typeof createTooltipController<string>>

const panelHandlers = (pointing: Pointing | undefined, tooltip: CutTooltip) =>
  Effect.sync(() => {
    let hovered: Element | null = null
    let focused: Element | null = null
    let on: Element | null = null
    const point = () => {
      const next = hovered ?? focused
      if (next === on) return
      on = next
      if (pointing)
        Effect.runSync(
          pointing.pointAt(next?.getAttribute("data-points") ?? null)
        )
      const row = next?.closest("li, tr")
      const text = row ? Effect.runSync(cutOff(row)) : ""
      if (row && text !== "")
        void tooltip.open({
          payload: text,
          anchor: { getBoundingClientRect: () => row.getBoundingClientRect() },
        })
      else tooltip.close()
    }
    const rowOf = ({ target }: { target: EventTarget }) =>
      target instanceof Element ? target.closest("[data-points]") : null
    return {
      onPointerOver: (event: PointerEvent) => {
        // A finger doesn't hover.
        if (event.pointerType === "touch") return
        hovered = rowOf(event)
        point()
      },
      onPointerLeave: () => {
        hovered = null
        point()
      },
      onFocus: (event: FocusEvent) => {
        if (!isFocusFromKeyboard()) return
        // A mouse left resting on the panel doesn't outrank the keyboard.
        hovered = null
        focused = rowOf(event)
        point()
      },
      onBlur: () => {
        focused = null
        point()
      },
    }
  })

// The panel's handlers: they point at the row, or the part of one, that is
// hovered or focused, and show in `tooltip` what it cuts off.
export function usePanelPointing(tooltip: CutTooltip) {
  const pointing = useContext(PointingContext)
  useEffect(
    () => () => {
      if (pointing) Effect.runSync(pointing.pointAt(null))
    },
    [pointing]
  )
  return useMemo(
    () => Effect.runSync(panelHandlers(pointing, tooltip)),
    [pointing, tooltip]
  )
}
