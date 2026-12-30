// Investor Harbor's graph as one SVG in its frame's world (map-canvas.ts). It
// renders what a frame never changes; `map-paint.ts` writes the rest, so a
// pan, a zoom or a tween renders nothing here.
// Decision: ui-sdk's Canvas behaviours draw Investor Harbor as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-investor-harbor-as-one-svg.md)
import { usePart } from "@ui-sdk/react/primitive"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { memo, type SVGAttributes } from "react"

import { mapCanvas } from "./map-canvas"
import { LOWERED } from "./map-emphasis"
import { DOT, PLACED } from "./map-paint"
import {
  GROUND,
  KIND_COLOR,
  KIND_SHAPE,
  LABEL_TYPE,
  LINK_COLOR,
  MARK_COLOR,
  type DotLook,
  type MoveMark,
  type Scene,
  type SceneNode,
  type SceneRing,
} from "./map-scene"
import { pointsOf } from "./map-shape"

// An Off list dot's outline: 12 dashes round it, whatever its size. Its stroke
// scales with it, so a frame writes its size (map-paint.ts).
const OUTLINE_DASHES = {
  pathLength: 24,
  strokeDasharray: "1 1",
  strokeLinecap: "round",
} as const

// A dot's colour, mixed into the map's as it is lowered, so that it still hides
// the links under it.
const dotFill = (color: string) =>
  Effect.succeed(
    `color-mix(in srgb, ${GROUND} calc(0.6 * var(${LOWERED}, 0%)), ${color})`
  )

// The colour of a code inside its dot: a filled dot's turns from dark to light
// as the dot is lowered, to be read on it.
const codeFill = (node: SceneNode) =>
  Effect.succeed(
    node.look === "filled"
      ? `color-mix(in srgb, var(--text-primary) var(${LOWERED}, 0%), var(--bg-canvas))`
      : node.color
  )

// How each look is drawn in `color`. A dot's outline keeps its width as the
// dot, drawn at `DOT`, is scaled.
const strokeOf = (look: DotLook, color: string) =>
  Effect.sync((): SVGAttributes<SVGElement> => {
    if (look === "off list")
      return {
        fill: GROUND,
        stroke: color,
        strokeOpacity: 0.7,
        strokeWidth: 2,
        ...OUTLINE_DASHES,
      }
    return look === "outlined"
      ? {
          fill: GROUND,
          stroke: color,
          strokeWidth: 2,
          vectorEffect: "non-scaling-stroke",
        }
      : {
          fill: color,
          stroke: GROUND,
          strokeWidth: 1,
          vectorEffect: "non-scaling-stroke",
        }
  })

// Round a text, to be read over the links and the bands.
const HALO = {
  stroke: GROUND,
  strokeWidth: 3,
  strokeLinejoin: "round",
  paintOrder: "stroke",
} as const

// A mark's radius, as a part of its dot's.
const MARK = 0.45

// Round (0, 0). One of no `radius` has its size written by the painter, to
// its first element.
export function Dot({
  mark,
  ...dot
}: Pick<SceneNode, "shape" | "look" | "color" | "mark"> & {
  radius: number | undefined
}) {
  return (
    <>
      <Outline {...dot} />
      {mark && (
        <polygon
          data-mark=""
          points={pointsOf(KIND_SHAPE.owner, (dot.radius ?? DOT) * MARK)}
          fill={dot.look === "filled" ? GROUND : KIND_COLOR.owner}
        />
      )}
    </>
  )
}

function Outline({
  shape,
  look,
  color,
  radius,
}: Pick<SceneNode, "shape" | "look" | "color"> & {
  radius: number | undefined
}) {
  const stroke = Effect.runSync(
    Effect.flatMap(dotFill(color), (fill) => strokeOf(look, fill))
  )
  if (shape === "circle") return <circle r={radius} {...stroke} />
  const points = radius === undefined ? undefined : pointsOf(shape, radius)
  return <polygon points={points} {...stroke} />
}

// The focus's ring, in Teal, round its dot drawn at `DOT`: clear of a
// square's corners.
// Decision: Investor Harbor sizes a stake's dot by its value and names each ring in a gap
// (apps/dashboard/docs/adr/0166-investor-harbor-sizes-a-stakes-dot-by-its-value-and-names-each-ring-in-a-gap.md)
function FocusRing({ shape }: Pick<SceneNode, "shape">) {
  return (
    <circle
      r={DOT * (shape === "square" ? 1.4 : 1.3)}
      fill="none"
      stroke="var(--accent-primary)"
      strokeOpacity={0.85}
      strokeWidth={1.5}
      vectorEffect="non-scaling-stroke"
    />
  )
}

// Each holder move's glyph, round (0, 0) in a mark of 7 px: an arrow up or
// down, a plus, two arrows across, a cross.
const MARK_GLYPH: Record<MoveMark, string> = {
  up: "M0 3.5V-3.5M-3 -0.5L0 -3.5 3 -0.5",
  down: "M0 -3.5V3.5M-3 0.5L0 3.5 3 0.5",
  new: "M0 -3.5V3.5M-3.5 0H3.5",
  transfer: "M-3.5 -1.5H3.5L1.5 -3.5M3.5 1.5H-3.5L-1.5 3.5",
  "off list": "M-2.8 -2.8L2.8 2.8M2.8 -2.8L-2.8 2.8",
}

// A holder move's mark: its glyph on a disc of the map's ground, in its
// colour. A frame places it by its `viewBox`, as a dot (map-paint.ts).
function Mark({ id, move }: { id: string; move: MoveMark }) {
  const color = MARK_COLOR[move]
  return (
    <svg data-move={id} width={PLACED} height={PLACED} overflow="visible">
      <circle r={7} fill={GROUND} stroke={color} strokeWidth={1.2} />
      <path
        d={MARK_GLYPH[move]}
        fill="none"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// Each line under the one before, in its own type's ems.
const NAME_STEP = `${LABEL_TYPE.line / LABEL_TYPE.name}em`
const STAKE_STEP = `${(LABEL_TYPE.line - 1) / LABEL_TYPE.stake}em`

// A name in its lines, and under them its stake, in `LABEL_TYPE` at a scale
// of 1. A frame places its SVG by its `viewBox`, its first line's middle at
// (0, 0), as a dot, scales it with the zoom there, and hides its group: an
// SVG's `display` is the app's styles' (map-paint.ts).
function Name({ lines, stake }: Pick<SceneNode, "lines" | "stake">) {
  return (
    <svg width={PLACED} height={PLACED} overflow="visible">
      <text fontSize={LABEL_TYPE.name}>
        {lines.map((line, at) => (
          <tspan key={at} x={0} dy={at === 0 ? 0 : NAME_STEP}>
            {line}
          </tspan>
        ))}
        {stake !== undefined && (
          <tspan
            x={0}
            dy={STAKE_STEP}
            fill="var(--text-secondary)"
            fontWeight={500}
            fontSize={LABEL_TYPE.stake}
          >
            {stake}
          </tspan>
        )}
      </text>
    </svg>
  )
}

// The most names lent at once to nodes not named at rest: the active node's,
// the searched one's and the satellites' round the node selected, 40 at most
// (map-scene.ts), with those of the ones before still fading out. A node past
// them shows its name as one is taken back.
const SPARES = 96
// A spare name's two lines and stake, each with the text node a frame writes
// its line to (map-paint.ts).
const SPARE = { lines: ["-", "-"], stake: "-" } as const

// Keeps its element, and the focus on it, from one scene to the next.
const Node = memo(function Node({ node }: { node: SceneNode }) {
  return usePart(
    mapCanvas,
    "node",
    { value: node.id, focus: node.focus, opens: node.opens },
    {
      "aria-label": node.text.replaceAll("\n", ", "),
      className: cn("outline-none", node.opens && "cursor-pointer"),
      children: (
        // A frame writes its `viewBox` (map-paint.ts).
        <svg width={PLACED} height={PLACED} overflow="visible">
          <Dot
            shape={node.shape}
            look={node.look}
            color={node.color}
            mark={node.mark}
            radius={node.look === "off list" ? undefined : DOT}
          />
          {node.focus && <FocusRing shape={node.shape} />}
        </svg>
      ),
    },
    "g"
  )
})

// Where what leaves fades out (map-leavers.ts): React renders nothing in it.
function Leavers({
  of,
}: {
  of: "circle" | "caption" | "node" | "code" | "label" | "link"
}) {
  return <g data-leaving={of} aria-hidden className="pointer-events-none" />
}

// How each ring is drawn: a band's annulus filled under a hairline, a band's
// ring as a dotted guide, an orbit solid and fainter, a satellite's, not a
// band's.
const circleOf = ({ fill, orbit }: SceneRing) =>
  Effect.succeed<SVGAttributes<SVGCircleElement>>(
    fill !== undefined
      ? { fill, stroke: "var(--border-subtle)", strokeWidth: 0.8 }
      : orbit
        ? { stroke: "var(--border-strong)", strokeOpacity: 0.45 }
        : {
            stroke: "var(--border-strong)",
            strokeDasharray: "1 5",
            strokeLinecap: "round",
          }
  )

const Circles = memo(function Circles({ scene }: { scene: Scene }) {
  return (
    <g aria-hidden className="pointer-events-none" fill="none">
      <Leavers of="circle" />
      {scene.rings.map((ring) => (
        <circle
          key={ring.id}
          data-circle={ring.id}
          {...Effect.runSync(circleOf(ring))}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
})

// A ring's name's pill: as wide as its text is at 10 px, in px.
const pillWidth = (label: string) => Effect.succeed(label.length * 7 + 16)

// A band's name on a pill over its ring's top, and under it an empty band's
// note. A frame places it by its `viewBox`, as a dot (map-paint.ts).
function Caption({ ring }: { ring: SceneRing }) {
  const width = Effect.runSync(pillWidth(ring.label))
  return (
    <svg
      data-caption={ring.id}
      width={PLACED}
      height={PLACED}
      overflow="visible"
    >
      <rect
        x={-width / 2}
        y={-9}
        width={width}
        height={18}
        rx={9}
        fill={GROUND}
        stroke="var(--border-subtle)"
      />
      <text fontSize={10} fontWeight={600} letterSpacing="0.06em">
        {ring.label}
      </text>
      {ring.note !== undefined && (
        <text y={22} fontSize={12} {...HALO}>
          {ring.note}
        </text>
      )}
    </svg>
  )
}

const Links = memo(function Links({ scene }: { scene: Scene }) {
  return (
    <g aria-hidden fill="none" stroke={LINK_COLOR}>
      <Leavers of="link" />
      {scene.links.map((link) => (
        <line
          key={link.id}
          data-link={link.id}
          {...(link.owner
            ? {
                stroke: KIND_COLOR.owner,
                strokeDasharray: "0.1 5",
                strokeLinecap: "round" as const,
              }
            : { strokeDasharray: link.dashed ? "3 3" : undefined })}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
})

// In a layer of their own, moved with the world but not zoomed.
function Texts({ scene }: { scene: Scene }) {
  return usePart(
    mapCanvas,
    "texts",
    {},
    {
      "aria-hidden": true,
      className: "pointer-events-none",
      textAnchor: "middle",
      dominantBaseline: "middle",
      children: <TextRows scene={scene} />,
    },
    "g"
  )
}

const TextRows = memo(function TextRows({ scene }: { scene: Scene }) {
  return (
    <>
      <g fill="var(--text-muted)">
        <Leavers of="caption" />
        {/* Only a band's first ring has one: a zoom would move an orbit's
            hundreds for nothing. */}
        {scene.rings.map(
          (ring) => ring.label !== "" && <Caption key={ring.id} ring={ring} />
        )}
      </g>
      {/* A filled square's code has no halo: the dot is its ground. */}
      <g fontSize={10} fontWeight={650}>
        <Leavers of="code" />
        {scene.nodes.map(
          (node) =>
            node.code !== undefined && (
              <text
                key={node.id}
                data-code={node.id}
                fontSize={node.focus ? 14 : undefined}
                fill={Effect.runSync(codeFill(node))}
              >
                {node.code}
              </text>
            )
        )}
      </g>
      <g fontSize={10} fontWeight={700} fill="var(--text-primary)" {...HALO}>
        {scene.nodes.map(
          (node) =>
            node.shares !== undefined && (
              <text key={node.id} data-share={node.id}>
                {`×${node.shares}`}
              </text>
            )
        )}
      </g>
      <g fontWeight={550} fill="var(--text-primary)" {...HALO}>
        <Leavers of="label" />
        {/* Any node's not named at rest, while it shows, under those that
            are: a frame lends it one of these and writes its lines
            (map-paint.ts). Rendered for each node, hidden or not, a name was
            11,400 more elements to style at 3,000 nodes, a filter of them
            103 ms a frame against 64; and one drawn as it first shows had
            every element of the map styled again, 119 ms, before ui-sdk was
            patched (`lend` in map-paint.ts). */}
        {Array.from(
          { length: Math.min(SPARES, scene.nodes.length) },
          (_, at) => (
            <g key={at} data-spare="">
              <Name {...SPARE} />
            </g>
          )
        )}
        {/* The focus's over its neighbours', and theirs over the rest. */}
        {[...scene.nodes].reverse().map(
          (node) =>
            node.labelled && (
              <g key={node.id} data-label={node.id}>
                <Name lines={node.lines} stake={node.stake} />
              </g>
            )
        )}
      </g>
      <g>
        {scene.nodes.map(
          (node) =>
            node.move !== undefined && (
              <Mark key={node.id} id={node.id} move={node.move} />
            )
        )}
      </g>
    </>
  )
})

// The scene's rings, under its links, under its dots.
function World({ scene }: { scene: Scene }) {
  return usePart(
    mapCanvas,
    "world",
    {},
    {
      children: (
        <>
          <Circles scene={scene} />
          <Links scene={scene} />
          <g>
            <Leavers of="node" />
            {scene.nodes.map((node) => (
              <Node key={node.id} node={node} />
            ))}
          </g>
          {/* Teal: what is pointed at, a click's target. */}
          <circle
            data-ring=""
            aria-hidden
            className="pointer-events-none"
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={2}
          />
          {/* Teal too, outside it: the node selected, its details in the
              side panel. */}
          <circle
            data-selection=""
            aria-hidden
            className="pointer-events-none"
            fill="none"
            stroke="var(--accent-primary)"
            strokeWidth={2.5}
          />
        </>
      ),
    },
    "g"
  )
}

// A group, not an image: an image's parts are hidden from a screen reader,
// and its nodes take the focus. `busy` while its next picture is laid out,
// when its nodes refocus nothing. The bench finds it by its role description
// (bench/investor-harbor/main.tsx).
export function MapDrawing({
  scene,
  label,
  busy,
}: {
  scene: Scene
  label: string
  busy: boolean
}) {
  return (
    <svg
      role="group"
      aria-roledescription="chart"
      aria-label={label}
      aria-busy={busy || undefined}
      className="block size-full aria-busy:[&_[data-node]]:cursor-progress"
    >
      <World scene={scene} />
      <Texts scene={scene} />
    </svg>
  )
}
