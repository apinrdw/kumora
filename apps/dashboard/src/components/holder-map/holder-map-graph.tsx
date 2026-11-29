// The Holder map's graph (spec apinrdw/kumora#733, "Rendering";
// apinrdw/kumora#735, apinrdw/kumora#770): the view model's nodes and links,
// laid out in a web worker and drawn as one SVG (map-drawing.tsx) in the
// viewport its frame pans and zooms (map-canvas.ts). A click on a node
// refocuses the map on it.
import {
  IconChevronDown,
  IconFocusCentered,
  IconMinus,
  IconPlus,
} from "@tabler/icons-react"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { Effect } from "effect"
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { usePart } from "@ui-sdk/react/primitive"
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar"
import { Tooltip, TooltipContent } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"

import { KButton } from "@/components/k/button"
import { kFocus, kTooltip } from "@/components/k/styles"
import type { HolderMapView } from "@/lib/holder-map"
import {
  type LegendEntry,
  type LinkMove,
  type Refocus,
  shownNodes,
} from "@/lib/holder-map-graph"
import { fitExtent, type Layout } from "@/lib/holder-map-layout"

import { MapDrawing } from "./map-drawing"
import {
  CUSTODIAN_COLOR,
  mapScene,
  MOVE_COLOR,
  ORIGIN_COLOR,
  STOCK_COLOR,
} from "./map-scene"
import { useHolderMapLayout } from "./use-holder-map-layout"
import { useMapCanvas } from "./use-map-canvas"

type Focus = NonNullable<HolderMapView["focus"]>

// A zoom button's step.
const BUTTON_ZOOM = 1.5
// The least width in px of a map whose legend starts open.
const LEGEND_OPEN_FROM = 720

// A disabled toolbar button keeps its focus, with aria-disabled.
const TOOL = "aria-disabled:pointer-events-none aria-disabled:opacity-50"

// What lies over the map.
const OVER = "absolute z-10 bg-surface/92"

// The map's size in px, as laid out.
function useSize(element: RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState<{ width: number; height: number }>()
  useEffect(() => {
    const current = element.current
    if (current === null) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return
      const { width, height } = entry.contentRect
      setSize({ width, height })
    })
    observer.observe(current)
    return () => observer.disconnect()
  }, [element])
  return size
}

const counted = (count: number, one: string, many: string) =>
  Effect.succeed(`${count} ${count === 1 ? one : many}`)

// What each focus's hops are: its first hop's, and the hop beyond's.
const HOPS: Record<
  Focus["kind"],
  readonly ["holder" | "stock", "holder" | "stock"]
> = {
  stock: ["holder", "stock"],
  holder: ["stock", "holder"],
  custodian: ["holder", "stock"],
}

// The map's name: what it is of, its first hop's holdings, its Off list
// while shown, and the hop beyond: a custodian focus's holders, then the
// stocks it holds for them.
const mapLabel = Effect.fnUntraced(function* (
  focus: Focus,
  showOffList: boolean
) {
  const [near, far] = HOPS[focus.kind]
  const drawn = focus.graph.nodes.filter((node) => !node.focus && !node.offList)
  const first = drawn.filter(({ kind }) => kind === near).length
  const beyond = drawn.filter(({ kind }) => kind === far).length
  const offList = showOffList
    ? focus.graph.nodes.filter((node) => node.offList).length
    : 0
  return [
    `Holder map of ${focus.title}: `,
    yield* counted(first, near, `${near}s`),
    offList === 0 ? "" : ` and ${offList} Off list`,
    beyond === 0
      ? ""
      : focus.kind === "custodian"
        ? `, in ${yield* counted(beyond, "stock", "stocks")}`
        : `, ${yield* counted(beyond, `other ${far}`, `other ${far}s`)} a hop beyond`,
    ". The side panel lists each.",
  ].join("")
})

// What the map shows with the Off list toggle as set: the extent fit to
// view, the shown nodes', so the toggle refits the map and keeps its
// layout; and the searched node while shown, so one the toggle hid since
// is neither labelled nor named.
function useShown(
  graph: Focus["graph"],
  layout: Layout | undefined,
  showOffList: boolean,
  searched: string | undefined
) {
  const shown = useMemo(
    () => Effect.runSync(shownNodes(graph.nodes, showOffList)),
    [graph, showOffList]
  )
  const extent = useMemo(
    () => layout && Effect.runSync(fitExtent(layout, shown)),
    [layout, shown]
  )
  return { extent, searchedNode: shown.find(({ id }) => id === searched) }
}

// What the map draws: the focus, once laid out, and until then the one before
// it, which takes no click or Enter.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
function usePicture(focus: Focus) {
  const layout = useHolderMapLayout(focus.graph)
  const [last, setLast] = useState<{ focus: Focus; layout: Layout }>()
  if (layout === undefined) return { picture: last, busy: true }
  if (last?.focus === focus && last.layout === layout)
    return { picture: last, busy: false }
  const picture = { focus, layout }
  setLast(picture)
  return { picture, busy: false }
}

export type HolderMapGraphProps = {
  focus: Focus
  // The page's Off list toggle, which hides the Off list holders' nodes.
  showOffList: boolean
  onRefocus: (refocus: Refocus) => void
  // The node a search highlighted: labelled, and named over the map.
  searched: string | undefined
  onClearSearched: () => void
}

// Fills what holds it.
export function HolderMapGraph({
  focus,
  showOffList,
  onRefocus,
  searched,
  onClearSearched,
}: HolderMapGraphProps) {
  const frame = useRef<HTMLDivElement>(null)
  const size = useSize(frame)
  const { picture, busy } = usePicture(focus)
  const layout = picture?.layout
  const shown = picture?.focus ?? focus
  const { graph, legend } = shown
  const { extent, searchedNode } = useShown(
    graph,
    layout,
    showOffList,
    searched
  )
  const scene = useMemo(
    () => layout && Effect.runSync(mapScene(graph, layout, showOffList)),
    [graph, layout, showOffList]
  )
  const drawn = size === undefined ? undefined : scene
  const { canvas, tooltip } = useMapCanvas({
    layout,
    extent,
    showOffList,
    size,
    scene: drawn,
    searched: searchedNode?.id,
    onActivate: busy
      ? undefined
      : (id) => {
          const node = graph.nodes.find((each) => each.id === id)
          if (node?.refocus === undefined || node.focus) return false
          onRefocus(node.refocus)
          return true
        },
  })
  const ariaLabel = useMemo(
    () => Effect.runSync(mapLabel(shown, showOffList)),
    [shown, showOffList]
  )
  const map = usePart(
    canvas,
    "root",
    {},
    {
      ref: frame,
      className:
        "relative h-full cursor-grab touch-none overflow-clip select-none active:cursor-grabbing",
      children: drawn ? (
        <MapDrawing scene={drawn} label={ariaLabel} busy={busy} />
      ) : (
        <p className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
          Laying out the map…
        </p>
      ),
    },
    "div"
  )
  return (
    <section aria-labelledby="holder-map-graph" className="relative size-full">
      <h2 id="holder-map-graph" className="sr-only">
        Map
      </h2>
      <Toolbar
        aria-label="Map view"
        className="absolute top-3 right-3 z-10 flex gap-1"
      >
        <ToolbarButton
          aria-label="Zoom in"
          disabled={!drawn}
          onClick={() => canvas.api.goal.zoomBy(BUTTON_ZOOM)}
          render={
            <KButton
              variant="secondary"
              size="sm"
              icon={IconPlus}
              className={TOOL}
            />
          }
        />
        <ToolbarButton
          aria-label="Zoom out"
          disabled={!drawn}
          onClick={() => canvas.api.goal.zoomBy(1 / BUTTON_ZOOM)}
          render={
            <KButton
              variant="secondary"
              size="sm"
              icon={IconMinus}
              className={TOOL}
            />
          }
        />
        <ToolbarButton
          aria-label="Fit to view"
          disabled={!drawn}
          onClick={() => canvas.api.fit()}
          render={
            <KButton
              variant="secondary"
              size="sm"
              icon={IconFocusCentered}
              className={TOOL}
            />
          }
        />
      </Toolbar>
      {searchedNode !== undefined && (
        <p
          aria-live="polite"
          className={cn(
            OVER,
            "top-15 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] text-muted-foreground"
          )}
        >
          <span>
            <span className="font-medium text-foreground">
              {searchedNode.name}
            </span>{" "}
            is labelled on the map.
          </span>
          {searchedNode.refocus !== undefined && (
            <KButton
              variant="secondary"
              size="sm"
              onClick={() =>
                searchedNode.refocus && onRefocus(searchedNode.refocus)
              }
            >
              Focus it
            </KButton>
          )}
          <KButton variant="ghost" size="sm" onClick={onClearSearched}>
            Clear
          </KButton>
        </p>
      )}
      {map}
      <Tooltip controller={tooltip}>
        <TooltipContent<string>
          sideOffset={8}
          className={cn(kTooltip, "pointer-events-none whitespace-pre-line")}
        >
          {(state) => state.payload}
        </TooltipContent>
      </Tooltip>
      <Legend
        entries={legend}
        startsOpen={size !== undefined && size.width >= LEGEND_OPEN_FROM}
      />
    </section>
  )
}

const SWATCH: Record<string, CSSProperties> = {
  stock: { background: STOCK_COLOR },
  holder: { background: "var(--text-secondary)" },
  custodian: { background: CUSTODIAN_COLOR },
  "5%": { background: "var(--text-secondary)" },
  "1%": { border: "2px solid var(--text-secondary)" },
  local: { background: ORIGIN_COLOR.local },
  foreign: { background: ORIGIN_COLOR.foreign },
  mixed: { background: ORIGIN_COLOR.mixed },
  unknown: { background: ORIGIN_COLOR.unknown },
}

// A move's swatch is a short stroke, as its link is drawn: Off list's
// dashed.
const MOVE_SWATCH = Object.fromEntries(
  Object.entries(MOVE_COLOR).map(([move, color]) => [
    move,
    move === "off list"
      ? {
          height: 2,
          width: 12,
          background: `repeating-linear-gradient(90deg, ${color} 0 3px, transparent 3px 5px)`,
        }
      : { height: 3, width: 12, borderRadius: 2, background: color },
  ])
) as Record<LinkMove, CSSProperties>

const LEGEND_NOTE: Partial<Record<string, string>> = {
  stock: "code inside",
  holder: "KSEI type inside, size by stake",
  custodian: "broker code inside, links by shares held",
  "5%": "filled",
  "1%": "outlined",
}

// Open or folded as it starts until the reader says.
function Legend({
  entries,
  startsOpen,
}: {
  entries: ReadonlyArray<LegendEntry>
  startsOpen: boolean
}) {
  const [chosen, setChosen] = useState<boolean>()
  return (
    <Collapsible
      open={chosen ?? startsOpen}
      onOpenChange={(open) => setChosen(open)}
      className={cn(
        OVER,
        "bottom-3 left-3 flex max-h-[calc(100%-7.5rem)] max-w-[calc(100%-1.5rem)] min-w-40 flex-col rounded-md border border-border text-[12px]"
      )}
    >
      <CollapsibleTrigger
        className={cn(
          "group flex items-center justify-between gap-4 rounded-md px-3 py-2 font-semibold",
          kFocus
        )}
      >
        Legend
        <IconChevronDown
          aria-hidden
          className="size-4 group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="min-h-0 overflow-y-auto px-3 pb-2">
        <ul
          aria-label="Legend"
          className="flex flex-col gap-1.5 text-muted-foreground"
        >
          {entries.map((entry) => (
            <li
              key={`${entry.kind} ${entry.key}`}
              className="flex items-center gap-2"
            >
              <span
                aria-hidden
                className="grid w-3 shrink-0 place-items-center"
              >
                {entry.kind === "move" ? (
                  <span style={MOVE_SWATCH[entry.key]} />
                ) : (
                  <span
                    className="size-2.5 rounded-full"
                    style={SWATCH[entry.key]}
                  />
                )}
              </span>
              <span>
                {entry.label}
                {LEGEND_NOTE[entry.key] && (
                  <span className="text-[11px]">
                    {" "}
                    ({LEGEND_NOTE[entry.key]})
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  )
}
