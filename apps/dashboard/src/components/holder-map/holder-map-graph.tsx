// The Holder map's graph (spec apinrdw/kumora#733, "Rendering";
// apinrdw/kumora#735, apinrdw/kumora#770): the view model's nodes and links,
// laid out in a web worker and drawn as one SVG (map-drawing.tsx) in the
// viewport its frame pans and zooms (map-canvas.ts). A click on a node
// refocuses the map on it.
import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react"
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
import { kTooltip } from "@/components/k/styles"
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

// The map's height in px, by which the bench
// (apps/e2e/bench/holder-map.bench.ts) finds its frame, and a zoom button's
// step.
const HEIGHT = 480
const BUTTON_ZOOM = 1.5

// A disabled toolbar button keeps its focus, with aria-disabled.
const TOOL = "aria-disabled:pointer-events-none aria-disabled:opacity-50"

// The map's width in px, as laid out.
function useWidth(element: RefObject<HTMLDivElement | null>) {
  const [width, setWidth] = useState<number>()
  useEffect(() => {
    const current = element.current
    if (current === null) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(current)
    return () => observer.disconnect()
  }, [element])
  return width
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
    ". The tables below list each.",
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
  // The node a search highlighted: labelled, and named above the map.
  searched: string | undefined
  onClearSearched: () => void
}

export function HolderMapGraph({
  focus,
  showOffList,
  onRefocus,
  searched,
  onClearSearched,
}: HolderMapGraphProps) {
  const frame = useRef<HTMLDivElement>(null)
  const width = useWidth(frame)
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
  const drawn = width === undefined ? undefined : scene
  const { canvas, tooltip } = useMapCanvas({
    layout,
    extent,
    showOffList,
    width,
    height: HEIGHT,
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
        "relative cursor-grab touch-none overflow-clip select-none active:cursor-grabbing",
      style: { height: HEIGHT },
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
    <section aria-labelledby="holder-map-graph" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="holder-map-graph" className="text-[15px] font-semibold">
          Map
        </h3>
        <Toolbar aria-label="Map view" className="flex gap-1">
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
          >
            Fit to view
          </ToolbarButton>
        </Toolbar>
      </div>
      {searchedNode !== undefined && (
        <p
          aria-live="polite"
          className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground"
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
      <div className="overflow-hidden rounded-md border border-border">
        {map}
      </div>
      <Tooltip controller={tooltip}>
        <TooltipContent<string>
          sideOffset={8}
          className={cn(kTooltip, "pointer-events-none whitespace-pre-line")}
        >
          {(state) => state.payload}
        </TooltipContent>
      </Tooltip>
      <Legend entries={legend} />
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

function Legend({ entries }: { entries: ReadonlyArray<LegendEntry> }) {
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted-foreground"
    >
      {entries.map((entry) => (
        <li
          key={`${entry.kind} ${entry.key}`}
          className="flex items-center gap-1.5"
        >
          {entry.kind === "move" ? (
            <span
              aria-hidden
              className="inline-block shrink-0"
              style={MOVE_SWATCH[entry.key]}
            />
          ) : (
            <span
              aria-hidden
              className="inline-block size-2.5 shrink-0 rounded-full"
              style={SWATCH[entry.key]}
            />
          )}
          {entry.label}
          {LEGEND_NOTE[entry.key] && (
            <span className="text-[11px]">({LEGEND_NOTE[entry.key]})</span>
          )}
        </li>
      ))}
    </ul>
  )
}
