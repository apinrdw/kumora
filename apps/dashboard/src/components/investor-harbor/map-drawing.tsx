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
  LINK_COLOR,
  type DotLook,
  type Scene,
  type SceneNode,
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

const Circles = memo(function Circles({ scene }: { scene: Scene }) {
  return (
    <g
      aria-hidden
      className="pointer-events-none"
      fill="none"
      stroke="var(--border-strong)"
      strokeDasharray="2 6"
    >
      <Leavers of="circle" />
      {/* An orbit is solid and fainter: a satellite's, not a band's. */}
      {scene.rings.map(({ id, orbit }) => (
        <circle
          key={id}
          data-circle={id}
          strokeDasharray={orbit ? "none" : undefined}
          strokeOpacity={orbit ? 0.45 : undefined}
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </g>
  )
})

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

// Round a text, to be read over the links.
const HALO = {
  stroke: GROUND,
  strokeWidth: 3,
  strokeLinejoin: "round",
  paintOrder: "stroke",
} as const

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
      <g fontSize={11} fill="var(--text-muted)" {...HALO}>
        <Leavers of="caption" />
        {/* An orbit has none: a zoom would move hundreds for nothing. */}
        {scene.rings.map(
          ({ id, label, orbit }) =>
            !orbit && (
              <text key={id} data-caption={id}>
                {label}
              </text>
            )
        )}
      </g>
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
      <g fontSize={13} fontWeight={550} fill="var(--text-primary)" {...HALO}>
        <Leavers of="label" />
        {/* The focus's over its neighbours', and theirs over the rest. */}
        {[...scene.nodes].reverse().map((node) => (
          <text key={node.id} data-label={node.id}>
            {node.label}
          </text>
        ))}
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
          <circle
            data-ring=""
            aria-hidden
            className="pointer-events-none"
            fill="none"
            stroke="var(--text-primary)"
            strokeWidth={2}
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
