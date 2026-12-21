// Investor Harbor's graph (spec apinrdw/kumora#733, "Rendering";
// apinrdw/kumora#735, apinrdw/kumora#770): the view model's nodes and links,
// laid out in a web worker and drawn as one SVG (map-drawing.tsx) in the
// viewport its frame pans and zooms (map-canvas.ts), under the chip bar of its
// filters and zoom. A click on a node selects it, and a double-click
// refocuses the map on it.
import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react"
import { Effect } from "effect"
import { type ComponentProps, useMemo, useRef, useState } from "react"

import { usePart } from "@ui-sdk/react/primitive"
import { Toolbar, ToolbarButton } from "@ui-sdk/react/toolbar"
import { Tooltip, TooltipContent } from "@ui-sdk/react/tooltip"
import { cn } from "@workspace/ui/lib/utils"

import { KButton } from "@/components/k/button"
import { kTooltip } from "@/components/k/styles"
import { useSize } from "@/components/use-size"
import type { InvestorHarborView } from "@/lib/investor-harbor"
import { drawnGraph, type Filter } from "@/lib/investor-harbor-filters"
import {
  mapKindOf,
  type MapNode,
  type Refocus,
} from "@/lib/investor-harbor-graph"
import { fitExtent, type Layout } from "@/lib/investor-harbor-layout"

import { ChipBar } from "./chip-bar"
import { MapDrawing } from "./map-drawing"
import type { Place } from "./map-paint"
import { mapScene, type Scene } from "./map-scene"
import { TAP } from "./phone"
import { useInvestorHarborLayout } from "./use-investor-harbor-layout"
import { useMapCanvas } from "./use-map-canvas"

type Focus = NonNullable<InvestorHarborView["focus"]>

// A zoom button's step.
const BUTTON_ZOOM = 1.5

// A disabled toolbar button keeps its focus, with aria-disabled.
const TOOL = cn(
  "aria-disabled:pointer-events-none aria-disabled:opacity-50",
  TAP
)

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

// The map's name: what it is of, and of what it shows its first hop's holdings,
// its Off list, and the hop beyond: a custodian focus's holders, then the
// stocks it holds for them.
const mapLabel = Effect.fnUntraced(function* (
  focus: Focus,
  shown: ReadonlyArray<MapNode>
) {
  const [near, far] = HOPS[focus.kind]
  const drawn = shown.filter((node) => !node.focus && !node.offList)
  const kinds = yield* Effect.forEach(drawn, mapKindOf)
  // A stock that only reports a holder focus is in neither hop.
  const reporting = drawn.filter(
    (node) => node.kind === "stock" && node.owner !== undefined && !node.holding
  ).length
  const first = kinds.filter((kind) => kind === near).length - reporting
  const beyond = kinds.filter((kind) => kind === far).length
  const owners = kinds.filter((kind) => kind === "owner").length
  const offList = shown.filter((node) => node.offList).length
  return [
    `Investor Harbor of ${focus.title}: `,
    yield* counted(first, near, `${near}s`),
    offList === 0 ? "" : ` and ${offList} Off list`,
    beyond === 0
      ? ""
      : focus.kind === "custodian"
        ? `, in ${yield* counted(beyond, "stock", "stocks")}`
        : `, ${yield* counted(beyond, `other ${far}`, `other ${far}s`)} a hop beyond`,
    owners === 0
      ? ""
      : `, ${yield* counted(owners, "ultimate beneficial owner", "ultimate beneficial owners")} with no stake on it`,
    reporting === 0
      ? ""
      : `, ${yield* counted(reporting, "stock that reports", "stocks that report")} it as an ultimate beneficial owner`,
    ". The side panel lists each.",
  ].join("")
})

// What the map shows with its filters as set: its nodes and links; the extent fit to
// view, theirs, so a filter refits the map and keeps its layout, and the same
// over the places a reader dragged them to; and the searched node while shown,
// so one a filter hid since is neither labelled nor named.
function useShown(
  graph: Focus["graph"],
  layout: Layout | undefined,
  hidden: ReadonlySet<Filter>,
  searched: string | undefined
) {
  const shown = useMemo(
    () => Effect.runSync(drawnGraph(graph, hidden)),
    [graph, hidden]
  )
  // A fit shows what is drawn at rest: what is drawn on demand may reach
  // past it.
  const resting = useMemo(
    () => shown.nodes.filter(({ id }) => !shown.dormant.has(id)),
    [shown]
  )
  const extent = useMemo(
    () => layout && Effect.runSync(fitExtent(layout, resting)),
    [layout, resting]
  )
  const extentOver = (moved: ReadonlyMap<string, Place>) =>
    layout && Effect.runSync(fitExtent(layout, resting, moved))
  return {
    shown,
    extent,
    extentOver,
    searchedNode: shown.nodes.find(({ id }) => id === searched),
  }
}

// What lies over the map's top left: a search's note, or the filters'.
const OVER_CLASSES =
  "absolute top-3 left-3 z-10 max-w-[calc(100%-1.5rem)] bg-surface/92"

// What the map draws: the focus, once laid out, and until then the one before
// it, which takes no click or Enter.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
function usePicture(focus: Focus) {
  const layout = useInvestorHarborLayout(focus.graph)
  const [last, setLast] = useState<{ focus: Focus; layout: Layout }>()
  if (layout === undefined) return { picture: last, busy: true }
  if (last?.focus === focus && last.layout === layout)
    return { picture: last, busy: false }
  const picture = { focus, layout }
  setLast(picture)
  return { picture, busy: false }
}

// What the picture drawn hides: while the next is laid out, the filters it
// was drawn with, as what starts hidden goes by the focus (`onDemandOf`), and
// the next focus's would hide the node a refocus keeps.
function usePictureHidden(hidden: ReadonlySet<Filter>, busy: boolean) {
  const [drawnHidden, setDrawnHidden] = useState(hidden)
  if (!busy && drawnHidden !== hidden) setDrawnHidden(hidden)
  return busy ? drawnHidden : hidden
}

// What is drawn, and what of it is shown with what it hides.
function useDrawn(focus: Focus, hidden: ReadonlySet<Filter>) {
  const { picture, busy } = usePicture(focus)
  const pictureHidden = usePictureHidden(hidden, busy)
  return {
    busy,
    layout: picture?.layout,
    pictured: picture?.focus ?? focus,
    hidden: pictureHidden,
  }
}

// The node of `id` if it opens a map, which the focus doesn't.
const opener = ({ nodes }: Focus["graph"], id: string | null) =>
  Effect.sync(() => {
    const node = nodes.find((each) => each.id === id)
    return node?.refocus === undefined || node.focus ? undefined : node
  })

// What a click or Enter does: selects a node that opens a map, selects none
// on the focus or empty map, and leaves the selection on a custodian, which
// opens none. A double-click refocuses on a node that opens one. A map still
// laid out takes none of them. The node selected is ringed while shown.
// Decision: a click on Investor Harbor selects a node, and a refocus is asked for
// (apps/dashboard/docs/adr/0169-a-click-on-investor-harbor-selects-a-node-and-a-refocus-is-asked-for.md)
const selectionOf = (
  graph: Focus["graph"],
  {
    shown,
    busy,
    selected,
    onSelect,
    onRefocus,
  }: Pick<InvestorHarborGraphProps, "selected" | "onSelect" | "onRefocus"> & {
    readonly shown: ReadonlyArray<MapNode>
    readonly busy: boolean
  }
) =>
  Effect.sync(() => ({
    selected: shown.some(({ id }) => id === selected) ? selected : undefined,
    onSelect: busy
      ? undefined
      : (id: string | null) => {
          const node = Effect.runSync(opener(graph, id))
          if (node !== undefined) onSelect?.(node.id)
          else if (
            id === null ||
            graph.nodes.some((each) => each.focus && each.id === id)
          )
            onSelect?.(undefined)
        },
    onRefocus: busy
      ? undefined
      : (id: string) => {
          const refocus = Effect.runSync(opener(graph, id))?.refocus
          if (refocus !== undefined) onRefocus(refocus)
        },
  }))

export type InvestorHarborGraphProps = {
  focus: Focus
  // What the chip bar's chips hide, the same set until one is pressed.
  hidden: ReadonlySet<Filter>
  onHide: (filter: Filter, hide: boolean) => void
  onRefocus: (refocus: Refocus) => void
  // The node a search highlighted: labelled, and named over the map.
  searched: string | undefined
  onClearSearched: () => void
  // The node selected, whose details the side panel shows; none for its
  // overview.
  selected?: string | undefined
  onSelect?: (id: string | undefined) => void
}

// Fills what holds it.
export function InvestorHarborGraph({
  focus,
  hidden,
  onHide,
  onRefocus,
  searched,
  onClearSearched,
  selected,
  onSelect,
}: InvestorHarborGraphProps) {
  const frame = useRef<HTMLDivElement>(null)
  const size = useSize(frame)
  const {
    busy,
    layout,
    pictured,
    hidden: pictureHidden,
  } = useDrawn(focus, hidden)
  const { graph, chips } = pictured
  const { shown, extent, extentOver, searchedNode } = useShown(
    graph,
    layout,
    pictureHidden,
    searched
  )
  const scene = useMemo(
    () => layout && Effect.runSync(mapScene(graph, layout, shown)),
    [graph, layout, shown]
  )
  const drawn = size === undefined ? undefined : scene
  const { canvas, tooltip } = useMapCanvas({
    map: graph.key,
    layout,
    extent,
    extentOver,
    hidden: pictureHidden,
    size,
    scene: drawn,
    searched: searchedNode?.id,
    ...Effect.runSync(
      selectionOf(graph, {
        shown: shown.nodes,
        busy,
        selected,
        onSelect,
        onRefocus,
      })
    ),
  })
  const ariaLabel = useMemo(
    () => Effect.runSync(mapLabel(pictured, shown.nodes)),
    [pictured, shown]
  )
  const map = usePart(
    canvas,
    "root",
    {},
    {
      ref: frame,
      // `contain-paint`: painted apart from the page. As a chip's colours
      // ease, a browser went over each of 3,000 nodes again for every frame
      // of it, 95 ms of painting a filter against 23 (a trace of
      // `vp run bench:investor-harbor`'s page); the frame clips already.
      className:
        "relative h-full cursor-grab touch-none overflow-clip contain-paint select-none active:cursor-grabbing",
      children: <Drawing scene={drawn} label={ariaLabel} busy={busy} />,
    },
    "div"
  )
  return (
    <section
      aria-labelledby="investor-harbor-graph"
      className="flex size-full flex-col"
    >
      <h2 id="investor-harbor-graph" className="sr-only">
        Map
      </h2>
      <ChipBar
        entries={chips}
        focus={pictured.kind}
        hidden={pictureHidden}
        onHide={onHide}
      >
        <ViewButtons canvas={canvas} disabled={!drawn} />
      </ChipBar>
      <div className="relative min-h-0 flex-1">
        {searchedNode !== undefined && (
          <Searched
            node={searchedNode}
            onRefocus={onRefocus}
            onClear={onClearSearched}
          />
        )}
        <AllHidden but={pictured.title} nodes={shown.nodes.length} />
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
    </section>
  )
}

// The map, once laid out.
function Drawing({
  scene,
  ...rest
}: Omit<ComponentProps<typeof MapDrawing>, "scene"> & {
  scene: Scene | undefined
}) {
  if (scene !== undefined) return <MapDrawing scene={scene} {...rest} />
  return (
    <p className="flex h-full items-center justify-center text-[13px] text-muted-foreground">
      Laying out the map…
    </p>
  )
}

// Zoom the map out and in, and fit it.
function ViewButtons({
  canvas,
  disabled,
}: {
  canvas: ReturnType<typeof useMapCanvas>["canvas"]
  disabled: boolean
}) {
  return (
    <Toolbar aria-label="Map view" className="flex shrink-0 gap-1">
      <ToolbarButton
        aria-label="Zoom out"
        disabled={disabled}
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
        aria-label="Zoom in"
        disabled={disabled}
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
        aria-label="Fit to view"
        disabled={disabled}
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
  )
}

// Names the node a search highlighted.
function Searched({
  node: { name, refocus },
  onRefocus,
  onClear,
}: {
  node: MapNode
  onRefocus: (refocus: Refocus) => void
  onClear: () => void
}) {
  return (
    <p
      aria-live="polite"
      className={cn(
        OVER_CLASSES,
        "flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-1.5 text-[13px] text-muted-foreground"
      )}
    >
      <span>
        <span className="font-medium text-foreground">{name}</span> is labelled
        on the map.
      </span>
      {refocus !== undefined && (
        <KButton
          variant="secondary"
          size="sm"
          onClick={() => onRefocus(refocus)}
          className={TAP}
        >
          Focus it
        </KButton>
      )}
      <KButton variant="ghost" size="sm" onClick={onClear} className={TAP}>
        Clear
      </KButton>
    </p>
  )
}

// Says that the filters hide every node `but` one; always there, so that a
// screen reader hears it.
function AllHidden({
  but,
  nodes,
}: {
  but: string
  // How many the map shows.
  nodes: number
}) {
  return (
    <div role="status" className={OVER_CLASSES}>
      {nodes === 1 && (
        <p className="rounded-md border border-border px-3 py-1.5 text-[13px] text-muted-foreground">
          The filters hide every node but{" "}
          <span className="font-medium text-foreground">{but}</span>.
        </p>
      )}
    </div>
  )
}
