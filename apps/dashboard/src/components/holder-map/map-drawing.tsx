// The Holder map's graph as one SVG in its frame's world (map-canvas.ts). It
// renders what a frame never changes; `map-paint.ts` writes the rest, so a
// pan, a zoom or a tween renders nothing here.
// Decision: ui-sdk's Canvas behaviours draw the Holder map as one SVG
// (apps/dashboard/docs/adr/0144-ui-sdk-canvas-draws-the-holder-map-as-one-svg.md)
import { usePart } from "@ui-sdk/react/primitive"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { memo } from "react"

import { mapCanvas } from "./map-canvas"
import { LOWERED } from "./map-emphasis"
import { DOT, PLACED } from "./map-paint"
import {
  OFF_LIST_OPACITY,
  type Scene,
  type SceneNode,
  SURFACE,
} from "./map-scene"

// An Off list dot's ring: 12 dashes round it, whatever its size. Its stroke
// scales with it, so a frame writes its radius (map-paint.ts).
const RING_DASHES = {
  pathLength: 24,
  strokeDasharray: "1 1",
  strokeLinecap: "round",
} as const

// A dot's colour, mixed into the map's as it is lowered, so that it still hides
// the links under it.
const dotFill = (color: string) =>
  Effect.succeed(
    `color-mix(in srgb, ${SURFACE} calc(0.6 * var(${LOWERED}, 0%)), ${color})`
  )

// The colour of a code inside its dot: a filled dot's turns from dark to light
// as the dot is lowered, to be read on it.
const codeFill = (node: SceneNode) =>
  Effect.succeed(
    node.look === "filled"
      ? `color-mix(in srgb, var(--text-primary) var(${LOWERED}, 0%), var(--bg-canvas))`
      : node.color
  )

function Dot({ node }: { node: SceneNode }) {
  const color = Effect.runSync(dotFill(node.color))
  if (node.look === "off list")
    return (
      <circle
        fill={SURFACE}
        stroke={color}
        strokeOpacity={OFF_LIST_OPACITY + 0.2}
        strokeWidth={1.5}
        {...RING_DASHES}
      />
    )
  return node.look === "outlined" ? (
    <circle
      r={DOT}
      vectorEffect="non-scaling-stroke"
      fill={SURFACE}
      stroke={color}
      strokeWidth={2}
    />
  ) : (
    <circle
      r={DOT}
      vectorEffect="non-scaling-stroke"
      fill={color}
      stroke={SURFACE}
      strokeWidth={1}
    />
  )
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
          <Dot node={node} />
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
      {scene.rings.map(({ id }) => (
        <circle key={id} data-circle={id} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  )
})

const Links = memo(function Links({ scene }: { scene: Scene }) {
  return (
    <g aria-hidden fill="none" strokeLinecap="round">
      <Leavers of="link" />
      {scene.links.map((link) => (
        <line
          key={link.id}
          data-link={link.id}
          stroke={link.color}
          strokeDasharray={link.dashed ? "3 3" : undefined}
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
      <g
        fontSize={11}
        fill="var(--text-muted)"
        stroke={SURFACE}
        strokeWidth={3}
        strokeLinejoin="round"
        paintOrder="stroke"
      >
        <Leavers of="caption" />
        {scene.rings.map(({ id, label }) => (
          <text key={id} data-caption={id}>
            {label}
          </text>
        ))}
      </g>
      <g fontSize={10} fontWeight={650}>
        <Leavers of="code" />
        {scene.nodes.map(
          (node) =>
            node.code !== undefined && (
              <text
                key={node.id}
                data-code={node.id}
                fill={Effect.runSync(codeFill(node))}
              >
                {node.code}
              </text>
            )
        )}
      </g>
      <g fontSize={11} fontWeight={550} fill="var(--text-primary)">
        <Leavers of="label" />
        {scene.nodes.map((node) => (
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
// when its nodes refocus nothing.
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
