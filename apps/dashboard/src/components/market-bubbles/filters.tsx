import {
  IconAdjustmentsHorizontal,
  IconCamera,
  IconSearch,
  IconX,
} from "@tabler/icons-react"
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer"
import type { SectorName } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { useRef, useState, type KeyboardEvent } from "react"

import { KButton, KIconButton } from "@/components/k/button"
import { KInput } from "@/components/k/input"
import { KSegmentedControl } from "@/components/k/segmented-control"
import { KSelect } from "@/components/k/select"
import { SECTORS } from "@/lib/bubble-sectors"
import {
  BUBBLE_WINDOWS,
  type BubbleView,
  type ColourMetric,
  type SizeMetric,
  type TopN,
} from "@/lib/bubble-view"
import type { MarketBubblesSearch } from "@/lib/market-bubbles-search"

import type { BubbleFrame } from "./use-bubble-frame"

const SIZE_OPTIONS: ReadonlyArray<{ value: SizeMetric; label: string }> = [
  { value: "value", label: "Value" },
  { value: "volume", label: "Volume" },
  { value: "freq", label: "Frequency" },
]
const COLOUR_OPTIONS: ReadonlyArray<{ value: ColourMetric; label: string }> = [
  { value: "delta", label: "Buy/Sell delta %" },
  { value: "change", label: "Price change %" },
]
const TOP_OPTIONS: ReadonlyArray<{ value: TopN; label: string }> = [
  { value: 100, label: "Top 100" },
  { value: 50, label: "Top 50" },
  { value: "all", label: "All" },
]

// "All sectors" is no sector in the URL.
const ALL_SECTORS = "all"
const SECTOR_OPTIONS: ReadonlyArray<{
  value: SectorName | typeof ALL_SECTORS
  label: string
}> = [
  { value: ALL_SECTORS, label: "All sectors" },
  ...SECTORS.map((sector) => ({ value: sector, label: sector })),
]

interface FiltersProps {
  view: BubbleView
  onChange: (patch: MarketBubblesSearch) => void
  frame: BubbleFrame
  find: string
  onFind: (find: string) => void
  // The link of the largest bubble `find` matches.
  findMatch: () => HTMLElement | undefined
  onSnapshot: () => void
  // Also the drawer when the `@container/map` holding them is narrower than
  // 18rem: a pane of Market Ocean's.
  inPane?: boolean
}

// Which of the row and the drawer's trigger shows, by width. Literal class
// names, so Tailwind finds each one.
const SHOWN = {
  window: { row: "max-lg:hidden", trigger: "lg:hidden" },
  pane: {
    row: "max-lg:hidden @max-[18rem]/map:hidden",
    trigger: "lg:@min-[18rem]/map:hidden",
  },
}

// The controls in a row, or below `lg` (or in a narrow pane) one Filters row
// that opens them in a drawer, so the map keeps the phone's screen.
export function Filters(props: FiltersProps) {
  const { view, frame, findMatch, inPane = false } = props
  const shown = SHOWN[inPane ? "pane" : "window"]
  const [open, setOpen] = useState(false)
  // Whether the drawer closes onto the match.
  const toMatch = useRef(false)
  return (
    <>
      <Controls
        {...props}
        onFindEnter={() => findMatch()?.focus()}
        className={shown.row}
      />
      {/* The touch default, scroll-snap, takes no mouse or pen drag. */}
      <Drawer
        driver="pointer"
        open={open}
        onOpenChange={(next) => {
          toMatch.current = false
          setOpen(next)
        }}
      >
        <div className={cn("flex items-center gap-3 text-xs", shown.trigger)}>
          <DrawerTrigger
            render={
              <KButton
                variant="secondary"
                size="sm"
                icon={IconAdjustmentsHorizontal}
              />
            }
          >
            Filters
          </DrawerTrigger>
          <span className="truncate text-muted-foreground">
            {[
              SIZE_OPTIONS.find((option) => option.value === view.size)?.label,
              view.window,
              TOP_OPTIONS.find((option) => option.value === view.top)?.label,
              view.sector,
              frame._tag === "Shown" && `${frame.bubbles.length} codes`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <DrawerBackdrop className="bg-black/10 supports-backdrop-filter:backdrop-blur-xs" />
        <DrawerContent
          finalFocus={() => (toMatch.current ? findMatch() : undefined)}
          className="max-w-none gap-4 border-x-0 bg-popover p-0 text-sm text-popover-foreground"
        >
          <div
            aria-hidden
            className="absolute inset-x-0 top-1.5 mx-auto h-1 w-9 rounded-full bg-border"
          />
          <DrawerTitle className="p-4 pb-0 font-heading text-base font-medium">
            Filters
          </DrawerTitle>
          <DrawerClose
            render={
              <KIconButton
                icon={IconX}
                label="Close"
                size="sm"
                tooltip={false}
                className="absolute top-3 right-3 text-foreground"
              />
            }
          />
          <Controls
            {...props}
            onFindEnter={() => {
              // The page is inert until the drawer lets go of the focus.
              toMatch.current = findMatch() !== undefined
              if (toMatch.current) setOpen(false)
            }}
            className="min-h-0 overflow-y-auto px-4 pt-1 pb-[calc(1rem+env(safe-area-inset-bottom))]"
          />
        </DrawerContent>
      </Drawer>
    </>
  )
}

function Controls({
  view,
  onChange,
  frame,
  find,
  onFind,
  onFindEnter,
  onSnapshot,
  className,
}: FiltersProps & { onFindEnter: () => void; className: string }) {
  const findKey = (event: KeyboardEvent) => {
    if (event.key === "Enter") onFindEnter()
    if (event.key !== "Escape" || find === "") return
    // Not the drawer's, while there is a search to clear.
    event.preventDefault()
    event.stopPropagation()
    onFind("")
  }
  return (
    <div
      className={cn(
        "flex flex-wrap items-end gap-x-3 gap-y-2 text-xs",
        className
      )}
    >
      <KSelect
        label="Size"
        size="xs"
        options={SIZE_OPTIONS}
        value={view.size}
        onValueChange={(size) => onChange({ size })}
        className="w-36"
      />
      <KSelect
        label="Colour"
        size="xs"
        options={COLOUR_OPTIONS}
        value={view.colour}
        onValueChange={(colour) => onChange({ colour })}
        className="w-44"
      />
      <KSegmentedControl
        label="Window"
        options={BUBBLE_WINDOWS.map((window) => ({
          value: window,
          label: window,
        }))}
        value={view.window}
        onPick={(window) => onChange({ window })}
      />
      <KSegmentedControl
        label="Codes shown"
        options={TOP_OPTIONS}
        value={view.top}
        onPick={(top) => onChange({ top })}
      />
      <KSelect
        label="Sector"
        size="xs"
        options={SECTOR_OPTIONS}
        value={view.sector ?? ALL_SECTORS}
        onValueChange={(sector) =>
          onChange({ sector: sector === ALL_SECTORS ? undefined : sector })
        }
        className="w-52"
      />
      <KInput
        type="search"
        label="Find a stock code"
        hideLabel
        icon={IconSearch}
        placeholder="Find a code"
        value={find}
        enterKeyHint="search"
        onChange={(event) => onFind(event.target.value)}
        onKeyDown={findKey}
        className="w-36"
      />
      {frame._tag === "Shown" && (
        <span className="pb-2 text-muted-foreground">
          {frame.bubbles.length} codes
        </span>
      )}
      <KButton
        variant="secondary"
        size="sm"
        icon={IconCamera}
        onClick={onSnapshot}
        disabled={frame._tag !== "Shown"}
        className="ml-auto"
      >
        Snapshot
      </KButton>
    </div>
  )
}
