// Investor Harbor's chip bar along the map's top edge (spec apinrdw/kumora#1053,
// "Chip bar"): each of the map's filters as a chip with its swatch, pressed
// while what it names shows, the Off list's with how many it hides; and at its
// end what zooms and fits the map. On a narrow screen the chips scroll
// sideways, and the zoom stays in view.
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { KChip } from "@/components/k/chip"
import type { Filter, FilterChip } from "@/lib/investor-harbor-filters"
import type { Band } from "@/lib/investor-harbor-graph"

import {
  KIND_COLOR,
  KIND_SHAPE,
  OFF_LIST_COLOR,
  ORIGIN_COLOR,
} from "./map-scene"
import { TAP } from "./phone"
import {
  BAND_SWATCH,
  type DotSwatch,
  HOLDER_SWATCH,
  OWNER_SWATCH,
  STOCK_SWATCH,
  Swatch,
} from "./swatch"

const SWATCH: Record<Exclude<Filter, Band>, DotSwatch> = {
  stock: STOCK_SWATCH,
  owner: OWNER_SWATCH,
  broker: {
    shape: KIND_SHAPE.broker,
    look: "filled",
    color: KIND_COLOR.broker,
  },
  "custodian bank": {
    shape: KIND_SHAPE["custodian bank"],
    // As the map tells it from a broker of the same shape.
    look: "outlined",
    color: KIND_COLOR["custodian bank"],
  },
  "off list": { ...HOLDER_SWATCH, look: "off list", color: OFF_LIST_COLOR },
  local: { ...HOLDER_SWATCH, color: ORIGIN_COLOR.local },
  foreign: { ...HOLDER_SWATCH, color: ORIGIN_COLOR.foreign },
}

const isOrigin = (key: Filter) =>
  Effect.succeed(key === "local" || key === "foreign")

export function ChipBar({
  entries,
  focus,
  hidden,
  onHide,
  children,
}: {
  entries: ReadonlyArray<FilterChip>
  // The focus's kind, which colours the bands' swatches.
  focus: keyof typeof BAND_SWATCH
  hidden: ReadonlySet<Filter>
  onHide: (filter: Filter, hide: boolean) => void
  // The zoom, at the end.
  children: ReactNode
}) {
  const swatches = { ...SWATCH, ...BAND_SWATCH[focus] }
  // The origins are set apart from the kinds before them.
  const apart = entries.findIndex(({ key }) => Effect.runSync(isOrigin(key)))
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-3 border-b border-border px-3 py-2">
      <ul
        aria-label="Filters"
        // As tall as the bar on a phone, which clips no chip's 44 px.
        // Decision: on a phone, Investor Harbor's controls take a 44 px tap
        // (apps/dashboard/docs/adr/0190-on-a-phone-investor-harbors-controls-take-a-44-px-tap.md)
        className="-my-1 flex min-w-0 flex-1 [scrollbar-width:none] items-center gap-1.5 overflow-x-auto py-1 max-md:-my-2 max-md:py-2"
      >
        {entries.map((entry, at) => (
          <li
            key={entry.key}
            className={cn(
              "flex shrink-0 items-center",
              at === apart && at > 0 && "ml-1.5 border-l border-border pl-3"
            )}
          >
            <KChip
              selected={!hidden.has(entry.key)}
              onSelectedChange={(shown) => onHide(entry.key, !shown)}
              count={entry.count}
              className={cn(
                "gap-1.5 pl-2.5 aria-[pressed=false]:text-muted-foreground aria-[pressed=false]:line-through",
                TAP
              )}
            >
              <Swatch
                dot={swatches[entry.key]}
                className={cn(
                  "size-3.5",
                  hidden.has(entry.key) && "opacity-35"
                )}
              />
              {/* A space before the count, which a screen reader then
                  names apart from the label. */}
              {entry.count === undefined ? entry.label : `${entry.label} `}
            </KChip>
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}
