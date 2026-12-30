import { IconCheck, IconChevronDown } from "@tabler/icons-react"
import { useNavigate } from "@tanstack/react-router"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { fetchDayStrip } from "@workspace/client"
import type { RecordedDay, WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Fiber, type Layer } from "effect"
import { useEffect, useRef, useState } from "react"

import { marketRuntime, type marketLayer } from "@/components/market-runtime"
import { Delta } from "@/components/k/delta"
import { kFocus } from "@/components/k/styles"
import { dayLabel } from "@/lib/format"

import { signInAgain } from "./sign-in-again"

const NO_DAYS: ReadonlyArray<RecordedDay> = []

// Decision: the day strip reloads past day-index.ts's 17:01 WIB cache
// (apps/dashboard/docs/adr/0027-the-day-strip-reloads-after-the-market-shuts.md)
const SEAL_SETTLED = "1 minute"

const stripLoad = (
  fresh: boolean,
  setDays: (days: ReadonlyArray<RecordedDay>) => void
) =>
  fetchDayStrip(fresh).pipe(
    Effect.flatMap((strip) => Effect.sync(() => setDays(strip))),
    Effect.catchTag("SignInRequired", () => signInAgain),
    Effect.catchCause((cause) =>
      Effect.logWarning("Day strip not loaded", cause)
    )
  )

// Runs `effect` until the effect hook's cleanup.
const fork = (
  effect: Effect.Effect<void, never, Layer.Success<typeof marketLayer>>
) => {
  const fiber = marketRuntime.runFork(effect)
  return () => {
    marketRuntime.runFork(Fiber.interrupt(fiber))
  }
}

/**
 * The recorded days, newest first; none while they don't load. Loaded on
 * mount, and again when the live date `today` turns over, for the day that
 * sealed since. `closedDay` is the day the loader says the market shut on,
 * none while it's open: a minute after it turns to a day, the days load
 * again past the browser's copy. A page holds this outside whatever it
 * remounts by day mode, or the 17:00 switch to today's close would start a
 * fresh hook at the closed day and never reload (spec apinrdw/kumora#908).
 */
export function useRecordedDays(today: WibDate, closedDay?: WibDate) {
  // Each load names the live date it was asked on.
  const [held, setHeld] = useState({ today, days: NO_DAYS })
  useEffect(
    () => fork(stripLoad(false, (days) => setHeld({ today, days }))),
    [today]
  )
  const shutOn = useRef(closedDay)
  useEffect(() => {
    const sealed = closedDay !== undefined && closedDay !== shutOn.current
    shutOn.current = closedDay
    if (!sealed) return
    return fork(
      Effect.delay(
        stripLoad(true, (days) => setHeld((last) => ({ ...last, days }))),
        SEAL_SETTLED
      )
    )
  }, [closedDay])
  return held.days
}

const LIVE = "live"

// The days in the dropdown read from across a 5120 px screen, as Market
// Ocean's strip is.
const WIDE_TEXT = "min-[160rem]:text-base min-[160rem]:leading-6"

function DayChange({ ihsg }: { ihsg: RecordedDay["ihsg"] }) {
  return (
    <span className="text-muted-foreground tabular-nums">
      {ihsg === undefined ? (
        "—"
      ) : (
        <>
          IHSG <Delta value={ihsg.changePercent} />
        </>
      )}
    </span>
  )
}

// The day strip (spec apinrdw/kumora#138, "Closed market and recorded
// days"), as a dropdown: Today · live, then each of `days`
// (`useRecordedDays`) with IHSG's change. `shown` is the URL's day; none
// means the live page. Picking a day opens it on the page it sits on, its
// other search params kept.
export function DayStrip({
  shown,
  days,
  wide = false,
}: {
  shown: WibDate | undefined
  days: ReadonlyArray<RecordedDay>
  // Larger text from 2560 px, for a strip read across a 5120 px screen.
  wide?: boolean
}) {
  const navigate = useNavigate()
  const picked = days.find(({ day }) => day === shown)
  const text = wide ? WIDE_TEXT : undefined
  return (
    <Select
      value={shown ?? LIVE}
      // A linked day shows before the days load.
      itemToLabel={(value) =>
        value === LIVE
          ? "Today · live"
          : Effect.runSync(dayLabel(value as WibDate))
      }
      onValueChange={(next) => {
        const day = days.find((recorded) => recorded.day === next)?.day
        void navigate({
          to: ".",
          search: (previous: Record<string, unknown>) => ({
            ...previous,
            day,
          }),
        })
      }}
    >
      <SelectLabel className="sr-only">Trading day</SelectLabel>
      <SelectTrigger
        className={cn(
          kFocus,
          "flex h-9 max-w-full min-w-0 items-center gap-2 rounded-md border border-border bg-card px-3 text-[13px] whitespace-nowrap select-none hover:bg-muted min-[160rem]:h-11 min-[160rem]:px-4 data-open:bg-muted",
          text
        )}
      >
        <SelectValue className="truncate font-semibold" />
        {picked !== undefined && <DayChange ihsg={picked.ihsg} />}
        <IconChevronDown
          aria-hidden
          stroke={1.75}
          className="size-4 shrink-0 text-muted-foreground"
        />
      </SelectTrigger>
      <SelectContent
        sideOffset={4}
        align="start"
        className={cn(
          "max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto rounded-sm border border-border bg-popover p-1 text-[13px] leading-5 text-popover-foreground shadow-popover",
          text
        )}
      >
        <SelectItem value={LIVE} label="Today · live" className={ITEM}>
          <span className="font-semibold">Today · live</span>
          <Check />
        </SelectItem>
        {days.map(({ day, ihsg }) => {
          const label = Effect.runSync(dayLabel(day))
          return (
            <SelectItem key={day} value={day} label={label} className={ITEM}>
              <span className="font-semibold">{label}</span>
              <DayChange ihsg={ihsg} />
              <Check />
            </SelectItem>
          )
        })}
      </SelectContent>
    </Select>
  )
}

const ITEM =
  "relative flex items-center gap-3 rounded-xs py-1 pr-8 pl-2 whitespace-nowrap data-highlighted:bg-selected data-selected:bg-muted"

function Check() {
  return (
    <SelectItemIndicator className="absolute right-2 flex size-4 items-center justify-center">
      <IconCheck aria-hidden className="size-4" />
    </SelectItemIndicator>
  )
}
