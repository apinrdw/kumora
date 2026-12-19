// The Broker inventory chart's frame, `plot | summary` (spec
// apinrdw/kumora#938, "Docked summary"): the Broker summary docks on the
// plot's right edge as a panel, open from 1100px of the tab's width and
// collapsed below it to a "Broker summary" tab that opens it. Open beside
// the plot, it narrows the plot; opened below 1100px, it lies over the
// plot's right side instead, which has no width to give. Docked beside the
// plot, a drag on its left edge sets its width (spec apinrdw/kumora#1065,
// "Columns"), which this browser keeps.
import { IconLayoutSidebarRightCollapse } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import { kFocus } from "@/components/k/styles"
import { makeStoredValue } from "@/lib/stored-value"

// The docked panel's width a drag can set, in px.
const MIN_WIDTH = 380
const MAX_WIDTH = 900
// An arrow key's step.
const KEY_STEP = 16

const clampWidth = (width: number) =>
  Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)))

// Decision: each browser keeps its own settings in localStorage
// (apps/dashboard/docs/adr/0021-each-browser-keeps-its-own-settings-in-localstorage.md)
//
// The width the member gave the docked panel, in px; none until they drag
// it, and nothing in the URL.
const storedWidth = Effect.runSync(
  makeStoredValue<number | undefined>({
    key: "kumora:stocks:broker-summary-width",
    parse: (raw) =>
      Effect.sync(() => {
        const width = Number(raw ?? Number.NaN)
        return Number.isFinite(width) ? clampWidth(width) : undefined
      }),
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
    Effect.runSync(storedWidth.write(clampWidth(next)))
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
        drag.current = {
          x: event.clientX,
          from:
            width ??
            event.currentTarget.parentElement?.getBoundingClientRect().width ??
            MIN_WIDTH,
        }
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const at = drag.current
        if (at === undefined) return
        at.to = clampWidth(at.from - (event.clientX - at.x))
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
        keep(
          (width ??
            event.currentTarget.parentElement?.getBoundingClientRect().width ??
            MIN_WIDTH) + step
        )
      },
    },
  }
}

// Until the member opens or collapses it, the tab's width decides, in CSS,
// so the server render and the first paint already agree.
type Dock = "open" | "collapsed" | undefined

// The panel at each width: over the plot below 1100px, beside it from
// there at 34rem, under the 600px its wide columns wait for, and 900px wide
// from 2600px, unless the member gave it a width.
const PANEL = {
  base: "absolute inset-y-0 right-0 z-20 w-[min(100%,34rem)] border-l border-border bg-card shadow-[-12px_0_24px_-12px_rgb(0_0_0/0.5)] @min-[68.75rem]/inventory:relative @min-[68.75rem]/inventory:z-auto @min-[68.75rem]/inventory:w-[var(--dock-width,34rem)] @min-[68.75rem]/inventory:shrink-0 @min-[68.75rem]/inventory:shadow-none @min-[162.5rem]/inventory:w-[var(--dock-width,56.25rem)]",
  open: "block",
  collapsed: "hidden",
  auto: "hidden @min-[68.75rem]/inventory:block",
}

const TAB = {
  open: "hidden",
  collapsed: "flex",
  auto: "flex @min-[68.75rem]/inventory:hidden",
}

export function BrokerSummaryDock({
  plot,
  summary,
}: {
  plot: ReactNode
  // The Broker summary, given the button that collapses its panel for its
  // heading row.
  summary: (collapse: ReactNode) => ReactNode
}) {
  const [dock, setDock] = useState<Dock>()
  const panel = useId()
  const tab = useRef<HTMLButtonElement>(null)
  const collapse = useRef<HTMLButtonElement>(null)
  // The button that moved the panel hides with it: focus goes to the one
  // that moves it back.
  useEffect(() => {
    if (dock === "open") collapse.current?.focus({ preventScroll: true })
    if (dock === "collapsed") tab.current?.focus({ preventScroll: true })
  }, [dock])
  const state = dock ?? "auto"
  const { width, grip } = useDockWidth()
  return (
    <div className="relative flex min-w-0">
      <div className="min-w-0 flex-1">{plot}</div>
      <button
        ref={tab}
        type="button"
        aria-expanded={false}
        aria-controls={panel}
        onClick={() => setDock("open")}
        className={cn(
          TAB[state],
          "hover:bg-elevated ml-1 w-7 shrink-0 items-center justify-center gap-1.5 rounded-sm border border-border py-3 text-[12px] font-medium text-muted-foreground hover:text-foreground",
          kFocus
        )}
      >
        <span className="[writing-mode:vertical-rl]">Broker summary</span>
      </button>
      <div
        id={panel}
        className={cn(PANEL.base, PANEL[state])}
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
          className={cn(
            "absolute inset-y-0 -left-1 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-[linear-gradient(90deg,transparent_3px,var(--ring)_3px,var(--ring)_5px,transparent_5px)] focus-visible:bg-[linear-gradient(90deg,transparent_3px,var(--ring)_3px,var(--ring)_5px,transparent_5px)] focus-visible:outline-none @min-[68.75rem]/inventory:block"
          )}
        />
        {/* The panel is as tall as the plot; its table scrolls within. */}
        {/* The summary's wide columns follow this box's width. */}
        <div className="@container/dock absolute inset-0 flex flex-col p-2 pl-3 @min-[68.75rem]/inventory:p-0 @min-[68.75rem]/inventory:pl-3">
          {summary(
            <button
              ref={collapse}
              type="button"
              aria-label="Collapse Broker summary"
              aria-expanded
              aria-controls={panel}
              onClick={() => setDock("collapsed")}
              className={cn(
                "hover:bg-elevated grid size-6 place-items-center rounded-sm text-muted-foreground hover:text-foreground",
                kFocus
              )}
            >
              <IconLayoutSidebarRightCollapse
                aria-hidden
                stroke={1.75}
                className="size-4"
              />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
