// The Holder map's legend (spec apinrdw/kumora#790, "Legend"), over the map's
// bottom left: each entry names what it hides and shows again as it is clicked.
import { IconChevronDown } from "@tabler/icons-react"
import { Checkbox } from "@ui-sdk/react/checkbox"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ComponentProps } from "react"

import { kFocus } from "@/components/k/styles"
import type { Filter, LegendEntry } from "@/lib/holder-map-filters"

import { Dot } from "./map-drawing"
import type { Size } from "./map-fit"
import {
  KIND_COLOR,
  KIND_SHAPE,
  OFF_LIST_COLOR,
  ORIGIN_COLOR,
} from "./map-scene"

// What lies over the map.
export const OVER = "absolute z-10 bg-surface/92"

// The least width in px of a map whose legend starts open.
export const LEGEND_OPEN_FROM = 720

// The legend's sizes in px, which its classes below give it: where it is from
// the corner, its width, its borders, and its trigger's, its note's, a row's,
// the origins' rule's and its padding's heights; and what it leaves of the
// map's height (`max-h`). A fit clears it by them: measuring it would come a
// frame after the map it lies over is first drawn.
const AWAY = 12
const WIDTH = 176
const BORDERS = 2
const TRIGGER = 36
const NOTE = 24
const ROW = 28
const RULE = 9
const PADDING = 8
const LEAVES = 120

type Swatch = Pick<ComponentProps<typeof Dot>, "shape" | "look" | "color">

const HOLDER = {
  shape: KIND_SHAPE.holder,
  look: "filled",
  // Of no one origin.
  color: "var(--text-secondary)",
} as const

const SWATCH: Record<Filter, Swatch> = {
  stock: { shape: KIND_SHAPE.stock, look: "filled", color: KIND_COLOR.stock },
  "5%": HOLDER,
  "1%": { ...HOLDER, look: "outlined" },
  broker: {
    shape: KIND_SHAPE.broker,
    look: "filled",
    color: KIND_COLOR.broker,
  },
  "custodian bank": {
    shape: KIND_SHAPE["custodian bank"],
    look: "filled",
    color: KIND_COLOR["custodian bank"],
  },
  "off list": { ...HOLDER, look: "off list", color: OFF_LIST_COLOR },
  local: { ...HOLDER, color: ORIGIN_COLOR.local },
  foreign: { ...HOLDER, color: ORIGIN_COLOR.foreign },
}

const isOrigin = ({ key }: LegendEntry) =>
  Effect.succeed(key === "local" || key === "foreign")

// The entry the origins' rule is above: the first of them, unless it is the
// first of all.
const ruledOf = Effect.fnUntraced(function* (
  entries: ReadonlyArray<LegendEntry>
) {
  const origins = yield* Effect.filter(entries, isOrigin)
  return origins[0] === entries[0] ? undefined : origins[0]
})

// The room the legend takes of the bottom left of a map of `size`.
export const legendSize = Effect.fnUntraced(function* (
  entries: ReadonlyArray<LegendEntry>,
  open: boolean,
  size: Size | undefined
) {
  if (entries.length === 0) return { width: 0, height: 0 }
  const rule = (yield* ruledOf(entries)) === undefined ? 0 : RULE
  const panel = open ? NOTE + entries.length * ROW + rule + PADDING : 0
  const height = TRIGGER + panel + BORDERS
  return {
    width: AWAY + WIDTH,
    height:
      AWAY +
      (size === undefined
        ? height
        : Math.max(0, Math.min(height, size.height - LEAVES))),
  }
})

export function Legend({
  entries,
  hidden,
  onHide,
  open,
  onOpen,
}: {
  entries: ReadonlyArray<LegendEntry>
  hidden: ReadonlySet<Filter>
  onHide: (filter: Filter, hide: boolean) => void
  open: boolean
  onOpen: (open: boolean) => void
}) {
  if (entries.length === 0) return null
  const ruled = Effect.runSync(ruledOf(entries))
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => onOpen(next)}
      className={cn(
        OVER,
        "bottom-[12px] left-[12px] flex max-h-[calc(100%-120px)] w-[176px] flex-col rounded-md border border-border text-[13px]"
      )}
    >
      <CollapsibleTrigger
        className={cn(
          "group flex h-[36px] shrink-0 items-center justify-between gap-4 rounded-md px-3 font-semibold",
          kFocus
        )}
      >
        Legend
        <IconChevronDown
          aria-hidden
          className="size-4 group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="min-h-0 overflow-y-auto px-1.5 pb-[8px]">
        <p className="h-[24px] px-1.5 text-[12px] leading-[20px] text-muted-foreground">
          Click to hide or show
        </p>
        <ul aria-label="Legend">
          {entries.map((entry) => (
            <li
              key={entry.key}
              className={cn(
                entry === ruled && "mt-[4px] border-t border-border pt-[4px]"
              )}
            >
              <Checkbox
                checked={!hidden.has(entry.key)}
                onCheckedChange={(shown) => onHide(entry.key, shown !== true)}
                className={cn(
                  "group hover:bg-elevated flex h-[28px] w-full cursor-pointer items-center justify-start gap-2.5 rounded-xs border-0 bg-transparent px-1.5 text-left text-foreground aria-[checked=false]:text-muted-foreground aria-[checked=false]:line-through",
                  kFocus,
                  "focus-visible:outline-offset-[-2px]"
                )}
              >
                <svg
                  aria-hidden
                  viewBox="-8 -8 16 16"
                  className="size-4 shrink-0 group-aria-[checked=false]:opacity-35"
                >
                  <Dot {...SWATCH[entry.key]} radius={6} />
                </svg>
                {entry.label}
              </Checkbox>
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  )
}
