import type { SectorName, StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useEffect, useRef, useState } from "react"

import { sectorOf, type SectorLookup } from "@/lib/bubble-sectors"
import {
  bubbleTone,
  sizeFigure,
  type BubbleFigures,
  type BubbleView,
} from "@/lib/bubbles"
import { compact, lots, pct, price, toneClass } from "@/lib/format"

import {
  bubbleLabels,
  labelUnder,
  sectorLabels,
  type LabelBox,
  type SectorLabel,
} from "./bubble-labels"
import { makeBubblePainter } from "./bubble-painter"
import {
  makeBubblePhysics,
  type Body,
  type BubbleTarget,
  type Room,
} from "./bubble-physics"
import {
  draggedOf,
  followPointer,
  NO_POINTER,
  type Hovered,
  type Pointer,
  type PointerView,
} from "./bubble-pointer"

// What the canvas keeps between frames and renders: the bubble a pointer is
// over and the press on one (Pointer), and each sector's label and where that
// label was last drawn.
interface Scene extends Pointer {
  labels: ReadonlyMap<SectorName, SectorLabel>
  boxes: ReadonlyArray<LabelBox>
}

const NO_SIZE: Room = { width: 0, height: 0 }

const NO_NAMES: ReadonlyMap<StockCode, string> = new Map()
const NO_SECTORS: SectorLookup = new Map()

// Every bubble of `bubbles` on one canvas, sized by `view`'s size metric and
// toned by its colour metric, easing between the figures each recompute
// brings, one cluster per sector of `sectors`, each labelled. A code that
// leaves shrinks out and one that joins grows in. Hovering a bubble grows it
// and shows its figures; dragging one shoves its neighbours aside; a click
// hands its code to `onPick`, and a click on a sector label hands its sector
// to `onPickSector`. A `search` rings the codes that contain it and dims the
// rest, without moving any. The page draws with it.
export function BubbleCanvas({
  bubbles,
  view,
  names = NO_NAMES,
  sectors = NO_SECTORS,
  search = "",
  onPick,
  onPickSector,
  className,
}: {
  bubbles: ReadonlyArray<BubbleFigures>
  view: BubbleView
  names?: ReadonlyMap<StockCode, string>
  sectors?: SectorLookup
  search?: string
  onPick: (code: StockCode) => void
  onPickSector?: (sector: SectorName) => void
  className?: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  // Its motion, which neither a frame nor a recompute renders.
  const [physics] = useState(() => Effect.runSync(makeBubblePhysics))
  const scene = useRef<Scene>({
    hovered: undefined,
    press: undefined,
    labels: new Map(),
    boxes: [],
  })
  // The latest props the frame loop reads: who a click goes to, and the
  // search, as a code would contain it.
  const latest = useRef({ onPick, onPickSector, query: "" })
  const [pointerView, showPointer] = useState<PointerView>(NO_POINTER)
  // The canvas's size in px, which the frame loop's resize sets.
  const [canvasSize, setCanvasSize] = useState(NO_SIZE)

  useEffect(() => {
    latest.current = {
      onPick,
      onPickSector,
      query: search.trim().toUpperCase(),
    }
  }, [onPick, onPickSector, search])

  // Each recompute, and each resize: the physics' new targets and the sector
  // labels. None while the canvas has no room, as behind a hidden tab. It
  // follows the size's figures: a render can hand back an equal size as a
  // new object, and the tooltip update it makes would rerun it each time.
  const { width, height } = canvasSize
  useEffect(() => {
    const targets = Effect.runSync(targetsOf(bubbles, sectors, view))
    const room = { width, height }
    if (!Effect.runSync(physics.retarget(targets, room))) return
    scene.current.labels = Effect.runSync(sectorLabels(bubbles, sectors, view))
    // The tooltip follows its bubble's new figures.
    showPointer((last) => {
      const code = scene.current.hovered
      const body = code === undefined ? undefined : physics.bodies.get(code)
      if (last.tip === undefined || body === undefined || body.leaving)
        return last.tip === undefined ? last : NO_POINTER
      return { ...last, tip: { ...last.tip, figures: body.figures } }
    })
  }, [physics, bubbles, view, sectors, width, height])

  // The frame loop: motion, then drawing.
  useEffect(() => {
    const element = host.current
    const surface = canvas.current
    const context = surface?.getContext("2d")
    if (element === null || surface === null || !context) return
    const painter = Effect.runSync(makeBubblePainter(surface, context))
    let room = NO_SIZE
    const resize = () => {
      room = { width: element.clientWidth, height: element.clientHeight }
      Effect.runSync(painter.resize(room))
      setCanvasSize((last) =>
        last.width === room.width && last.height === room.height ? last : room
      )
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(element)

    let frame = 0
    let tick = 0
    const draw = () => {
      frame = requestAnimationFrame(draw)
      const { hovered, labels } = scene.current
      const held = Effect.runSync(draggedOf(scene.current))
      const bodies = Effect.runSync(physics.step(room, { hovered, held }))
      if (bodies === undefined) return
      bodies.sort((a, b) => a.r - b.r)
      const { query } = latest.current
      const boxes = Effect.runSync(
        painter.paint({ bodies, labels, hovered, query })
      )
      scene.current.boxes = boxes
      if (tick++ % 10 === 0)
        Effect.runSync(expose(surface, { bodies, boxes, query }))
    }
    frame = requestAnimationFrame(draw)
    const unfollow = followPointer({
      surface,
      bodies: physics.bodies,
      pointer: scene.current,
      show: showPointer,
      pick: (code) => latest.current.onPick(code),
      labelAt: (x, y) =>
        latest.current.onPickSector &&
        Effect.runSync(labelUnder(scene.current.boxes, x, y)),
      pickSector: (sector) => latest.current.onPickSector?.(sector),
    })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      unfollow()
    }
  }, [physics])

  return (
    <div ref={host} className={cn("relative overflow-hidden", className)}>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`Market Bubbles: ${bubbles.length} stock codes`}
        className="absolute inset-0 size-full touch-none"
        style={{ cursor: pointerView.cursor }}
      />
      {pointerView.tip && (
        <BubbleTip
          hovered={pointerView.tip}
          view={view}
          name={names.get(pointerView.tip.figures.code)}
          sectors={sectors}
        />
      )}
    </div>
  )
}

// Each bubble of a recompute as the physics takes it.
const targetsOf = Effect.fnUntraced(function* (
  bubbles: ReadonlyArray<BubbleFigures>,
  sectors: SectorLookup,
  view: BubbleView
) {
  const targets: Array<BubbleTarget> = []
  for (const figures of bubbles)
    targets.push({
      code: figures.code,
      sector: yield* sectorOf(sectors, figures.code),
      tone: (yield* bubbleTone(figures, view)) ?? 0,
      figures,
      labels: yield* bubbleLabels(figures, view),
    })
  return targets
})

// What the e2e reads: the count, the largest bubble's code and centre, the
// search's match count and its largest match's centre, and each sector label's
// centre. `bodies` are the smallest first.
const expose = (
  surface: HTMLCanvasElement,
  {
    bodies,
    boxes,
    query,
  }: {
    readonly bodies: ReadonlyArray<Body>
    readonly boxes: ReadonlyArray<LabelBox>
    readonly query: string
  }
) =>
  Effect.sync(() => {
    const centre = (body: Body | undefined) =>
      body && `${Math.round(body.x)},${Math.round(body.y)}`
    const mark = (name: string, value: string | undefined) => {
      if (value === undefined) delete surface.dataset[name]
      else surface.dataset[name] = value
    }
    const staying = bodies.filter((body) => !body.leaving)
    const largest = staying.at(-1)
    const matches =
      query === "" ? [] : staying.filter((body) => body.code.includes(query))
    mark("bubbles", String(staying.length))
    mark("largest", largest?.code)
    mark("largestAt", centre(largest))
    mark("matches", String(matches.length))
    mark("matchAt", centre(matches.at(-1)))
    mark(
      "sectorLabels",
      JSON.stringify(
        Object.fromEntries(
          boxes.map((box) => [
            box.sector,
            `${Math.round((box.left + box.right) / 2)},${Math.round((box.top + box.bottom) / 2)}`,
          ])
        )
      )
    )
  })

// The hovered bubble's figures: its code and day change, its company and
// sector, its price, then the window's value, volume, frequency, Buy/Sell delta and
// change.
function BubbleTip({
  hovered,
  view,
  name,
  sectors,
}: {
  hovered: Hovered
  view: BubbleView
  name: string | undefined
  sectors: SectorLookup
}) {
  const { figures } = hovered
  const sector = Effect.runSync(sectorOf(sectors, figures.code))
  const percent = (n: number | undefined) =>
    n === undefined ? "—" : Effect.runSync(pct(n))
  const rows: ReadonlyArray<readonly [string, string, string?]> = [
    [
      "Price",
      figures.last === undefined ? "—" : Effect.runSync(price(figures.last)),
    ],
    [
      `Value (${view.window})`,
      Effect.runSync(sizeFigure("value", figures.value)),
    ],
    ["Volume", `${Effect.runSync(lots(Math.round(figures.volume)))} lots`],
    ["Frequency", Effect.runSync(compact(figures.frequency))],
    [
      "Buy/Sell delta",
      percent(figures.buySellDelta),
      Effect.runSync(toneClass(figures.buySellDelta)),
    ],
    [
      `Change (${view.window})`,
      percent(figures.change),
      Effect.runSync(toneClass(figures.change)),
    ],
  ]
  const width = 200
  const left = Math.min(hovered.x + 14, hovered.width - width - 4)
  const top = Math.min(hovered.y + 14, hovered.height - 190)
  return (
    <div
      role="tooltip"
      aria-label={`${figures.code} figures`}
      className="border-strong pointer-events-none absolute z-10 rounded-md border bg-popover px-2.5 py-2 text-xs shadow-popover"
      style={{ left: Math.max(4, left), top: Math.max(4, top), width }}
    >
      <div className="flex items-baseline justify-between gap-2 text-[13px] font-extrabold">
        <span>{figures.code}</span>
        <span
          className={cn("num", Effect.runSync(toneClass(figures.dayChange)))}
        >
          {percent(figures.dayChange)}
        </span>
      </div>
      <div className="mb-1 truncate text-muted-foreground">
        {name === undefined || name === "" ? sector : `${name} · ${sector}`}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3">
        {rows.map(([term, value, tone]) => (
          <div key={term} className="contents">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className={cn("num text-right", tone)}>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
