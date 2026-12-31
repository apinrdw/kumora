// The Broker inventory chart's frame, `plot | summary` (spec
// apinrdw/kumora#938, "Docked summary"): from 1100px of the tab's width the
// Broker summary docks on the plot's right edge as a panel, which narrows
// the plot; below it, it stacks full width under the plot (spec
// apinrdw/kumora#1065, "Narrow widths"). Always shown: nothing collapses
// it. Docked beside the plot, a drag on its left edge sets its width (spec
// apinrdw/kumora#1065, "Columns"), which this browser keeps.
import { Effect } from "effect"
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { makeStoredValue } from "@/lib/stored-value"

// The docked panel's width a drag can set, in px.
const MIN_WIDTH = 380
const MAX_WIDTH = 900
// An arrow key's step.
const KEY_STEP = 16

const clampWidth = (width: number) =>
  Effect.succeed(Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width))))

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
//
// The localStorage key of the width the member gave the docked panel.
// apps/e2e/tests/stocks-broker-inventory.spec.ts writes it too, as a literal:
// e2e can't import the dashboard.
export const WIDTH_KEY = "kumora:stocks:broker-summary-width"

// The width the member gave the docked panel, in px; none until they drag
// it, and nothing in the URL.
const storedWidth = Effect.runSync(
  makeStoredValue<number | undefined>({
    key: WIDTH_KEY,
    parse: (raw) => {
      const width = Number(raw ?? Number.NaN)
      return Number.isFinite(width)
        ? clampWidth(width)
        : Effect.succeed(undefined)
    },
    serialize: (width) =>
      Effect.succeed(width === undefined ? null : String(width)),
  })
)

// The panel's width: the stored one, or the one a drag in progress gives
// it, kept once the drag ends. A drag starts from the width the panel has.
function useDockWidth() {
  const stored = useSyncExternalStore(
    storedWidth.subscribe,
    storedWidth.snapshot,
    () => undefined
  )
  const [dragged, setDragged] = useState<number>()
  // Where the drag started, and the width it last gave: a pointerup can
  // come before React renders the last pointermove.
  const drag = useRef<{ x: number; from: number; to?: number }>(undefined)
  const width = dragged ?? stored
  const keep = (next: number) =>
    Effect.runSync(Effect.flatMap(clampWidth(next), storedWidth.write))
  // The width a drag or a key starts from: the panel's own, before any.
  const current = (grip: HTMLElement) =>
    width ?? grip.parentElement?.getBoundingClientRect().width ?? MIN_WIDTH
  // The drag ends, by release or cancel, keeping the width it gave.
  const end = () => {
    const to = drag.current?.to
    drag.current = undefined
    if (to !== undefined) keep(to)
    setDragged(undefined)
  }
  return {
    width,
    grip: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        // No text selection or native drag, which would cancel the pointer.
        event.preventDefault()
        event.currentTarget.setPointerCapture?.(event.pointerId)
        drag.current = { x: event.clientX, from: current(event.currentTarget) }
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const at = drag.current
        if (at === undefined) return
        at.to = Effect.runSync(clampWidth(at.from - (event.clientX - at.x)))
        setDragged(at.to)
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const step =
          event.key === "ArrowLeft"
            ? KEY_STEP
            : event.key === "ArrowRight"
              ? -KEY_STEP
              : 0
        if (step === 0) return
        event.preventDefault()
        keep(current(event.currentTarget) + step)
      },
    },
  }
}

// The summary under the plot below 1100px, its table scrolling past 70% of
// the screen's height; from 1100px beside the plot at 34rem, under the
// 600px its wide columns wait for, and 900px wide from 2600px, unless the
// member gave it a width. One element at every width, so a resize across
// 1100px keeps its focus, scroll and segment.
const PANEL =
  "relative min-w-0 border-t border-border pt-3 @min-[68.75rem]/inventory:w-[var(--dock-width,34rem)] @min-[68.75rem]/inventory:shrink-0 @min-[68.75rem]/inventory:border-t-0 @min-[68.75rem]/inventory:border-l @min-[68.75rem]/inventory:pt-0 @min-[162.5rem]/inventory:w-[var(--dock-width,56.25rem)]"

export function BrokerSummaryDock({
  plot,
  summary,
}: {
  plot: ReactNode
  summary: ReactNode
}) {
  const panel = useId()
  const { width, grip } = useDockWidth()
  return (
    <div className="flex min-w-0 flex-col gap-3 @min-[68.75rem]/inventory:flex-row @min-[68.75rem]/inventory:gap-0">
      <div className="min-w-0 @min-[68.75rem]/inventory:flex-1">{plot}</div>
      <div
        id={panel}
        className={PANEL}
        style={
          width === undefined
            ? undefined
            : ({ "--dock-width": `${width}px` } as CSSProperties)
        }
      >
        {/* Its left edge, docked beside the plot: a drag or an arrow key
            sets its width. */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Broker summary"
          aria-controls={panel}
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={width}
          tabIndex={0}
          {...grip}
          className="absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-[linear-gradient(90deg,transparent_3px,var(--ring)_3px,var(--ring)_5px,transparent_5px)] focus-visible:bg-[linear-gradient(90deg,transparent_3px,var(--ring)_3px,var(--ring)_5px,transparent_5px)] focus-visible:outline-none @min-[68.75rem]/inventory:block"
        />
        {/* Docked, the panel is as tall as the plot and its table scrolls
            within. The summary's wide columns follow this box's width. */}
        <div className="@container/dock flex flex-col @min-[68.75rem]/inventory:absolute @min-[68.75rem]/inventory:inset-0 @min-[68.75rem]/inventory:pl-3">
          {summary}
        </div>
      </div>
    </div>
  )
}
