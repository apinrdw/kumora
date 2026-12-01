// An archive's runs of the past 30 days by WIB day (lib/day-log.ts). The
// archive passes its runs, worded in its own terms.
import { IconChevronDown } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useState } from "react"

import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import {
  type DayLogFilter,
  type DayLogRun,
  type LoggedDay,
  loggedDays,
} from "@/lib/day-log"
import { count, dayLabel, wibClock } from "@/lib/format"
import { RETENTION_DAYS } from "@/server/archive/retention"

import { ArchiveCard, RunStatus } from "./archive-card"

const FILTERS: ReadonlyArray<{ value: DayLogFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "archive", label: "Archive" },
  { value: "parse", label: "Parse" },
  { value: "not-complete", label: "Not complete" },
]

const EMPTY = {
  all: `No run in the past ${RETENTION_DAYS} days.`,
  archive: `No archive run in the past ${RETENTION_DAYS} days.`,
  parse: `No parse run in the past ${RETENTION_DAYS} days.`,
  "not-complete": `Every run of the past ${RETENTION_DAYS} days is complete.`,
} as const satisfies Record<DayLogFilter, string>

// The days that show before "Show all 30 days".
const DAYS_SHOWN = 7

const TRIGGER = cn(
  "text-secondary-text hover:bg-elevated group inline-flex h-8 min-h-8 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-[13px] font-medium hover:text-foreground",
  kFocus
)

function Chevron() {
  return (
    <IconChevronDown
      aria-hidden
      stroke={1.75}
      className="size-4 group-data-open:rotate-180"
    />
  )
}

function RunRow({ run }: { run: DayLogRun }) {
  return (
    <li className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-start gap-x-3 py-1.5 text-[13px] leading-5 text-foreground @min-[44rem]:grid-cols-[3rem_12rem_6rem_minmax(0,1fr)]">
      <time dateTime={run.startedAt} className="num text-secondary-text">
        {Effect.runSync(wibClock(Date.parse(run.startedAt)))}
      </time>
      <span>{run.name}</span>
      <RunStatus outcome={run.outcome} />
      <span className="text-secondary-text col-span-2 col-start-2 [overflow-wrap:anywhere] @min-[44rem]:col-span-1 @min-[44rem]:col-start-4">
        {run.result}
      </span>
    </li>
  )
}

// Decision: a page renders a list of stored rows through BoundedRows
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
function Runs({
  runs,
  bound,
}: {
  runs: ReadonlyArray<DayLogRun>
  // The rows of the log's bound the days above leave.
  bound: number
}) {
  return (
    <BoundedRows rows={runs} bound={bound}>
      {(run) => <RunRow key={`${run.kind}/${run.id}`} run={run} />}
    </BoundedRows>
  )
}

function Day({
  day: { date, today, runs, shown },
  bound,
  open,
  onOpen,
}: {
  day: LoggedDay
  bound: number
  // Whether its quiet runs show.
  open: boolean
  onOpen: (open: boolean) => void
}) {
  const hydrated = useHydrated()
  const label = Effect.runSync(dayLabel(date))
  const quiet = runs.length - shown.length
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 px-5 py-3 @min-[44rem]:grid-cols-[6.5rem_minmax(0,1fr)]">
      <h3 className="py-1.5 text-[13px] leading-5 font-semibold">
        {today ? (
          <>
            Today{" "}
            <small className="block text-xs font-normal text-muted-foreground">
              {label}
            </small>
          </>
        ) : (
          label
        )}
      </h3>
      <Collapsible
        open={open}
        onOpenChange={(next) => onOpen(next)}
        disabled={!hydrated}
        className="min-w-0"
      >
        {/* Open, the panel lists every run in place of those always shown,
            so the day stays newest first. */}
        {!open && shown.length > 0 && (
          <ol>
            <Runs runs={shown} bound={bound} />
          </ol>
        )}
        {quiet > 0 && (
          <>
            <CollapsiblePanel render={<ol />}>
              <Runs runs={runs} bound={bound} />
            </CollapsiblePanel>
            <CollapsibleTrigger className={cn(TRIGGER, "-ml-2")}>
              {shown.length === 0
                ? Effect.runSync(count(quiet, "run", "runs"))
                : `${quiet} more`}
              , nothing new
              <span className="sr-only"> on {label}</span>
              <Chevron />
            </CollapsibleTrigger>
          </>
        )}
      </Collapsible>
    </div>
  )
}

/**
 * The runs of the past 30 days, newest first, by WIB day: `today` in full, an
 * earlier day's quiet runs folded, 7 days first. A filter shows every run it
 * keeps.
 */
export function DayLog({
  runs,
  today,
}: {
  // Newest first.
  runs: ReadonlyArray<DayLogRun>
  today: WibDate
}) {
  const hydrated = useHydrated()
  const [filter, setFilter] = useState<DayLogFilter>("all")
  const [allDays, setAllDays] = useState(false)
  // The earlier days whose quiet runs show, by date, so they stay open over a
  // filter, over fewer days and when the page reloads its data.
  const [openDays, setOpenDays] = useState<ReadonlySet<WibDate>>(new Set())
  const days = Effect.runSync(loggedDays(runs, filter, today))
  const newest = filter === "all" ? days.slice(0, DAYS_SHOWN) : days
  const older = days.slice(newest.length)
  // Each day's share of the rows the server renders: what the days before it
  // left.
  const bounds = days.map((_, index) =>
    Math.max(
      0,
      ROWS_SHOWN -
        days.slice(0, index).reduce((sum, { shown }) => sum + shown.length, 0)
    )
  )
  const dayOf = (day: LoggedDay, index: number) => (
    <Day
      key={day.date}
      day={day}
      bound={bounds[index] ?? 0}
      open={day.shown.length < day.runs.length && openDays.has(day.date)}
      onOpen={(open) => {
        const next = new Set(openDays)
        if (open) next.add(day.date)
        else next.delete(day.date)
        setOpenDays(next)
      }}
    />
  )
  return (
    <ArchiveCard
      title="Day log"
      aside={
        <ToggleGroup
          aria-label="Filter runs"
          deselectable={false}
          disabled={!hydrated}
          value={[filter]}
          onValueChange={([picked]) =>
            setFilter(
              FILTERS.find(({ value }) => value === picked)?.value ?? "all"
            )
          }
          className="border-strong inline-flex max-w-full overflow-hidden rounded-sm border p-0"
        >
          {FILTERS.map(({ value, label }) => (
            <Toggle
              key={value}
              value={value}
              className={cn(
                "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-8 cursor-pointer rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium not-first:border-l data-pressed:text-foreground",
                kFocus,
                // Inside the toggle, since the row clips what reaches past it.
                "focus-visible:-outline-offset-2"
              )}
            >
              {label}
            </Toggle>
          ))}
        </ToggleGroup>
      }
    >
      <div className="@container -mx-5 -mt-5">
        {days.length === 0 ? (
          <p className="text-secondary-text px-5 pt-5 text-sm leading-5">
            {EMPTY[filter]}
          </p>
        ) : (
          <Collapsible
            open={allDays && older.length > 0}
            onOpenChange={(next) => setAllDays(next)}
            disabled={!hydrated}
            className="divide-y divide-border"
          >
            {newest.map(dayOf)}
            {older.length > 0 && (
              <>
                <CollapsiblePanel className="divide-y divide-border">
                  {older.map((day, index) => dayOf(day, newest.length + index))}
                </CollapsiblePanel>
                <div className="px-5 pt-3">
                  <CollapsibleTrigger className={cn(TRIGGER, "-ml-2")}>
                    {allDays
                      ? `Show ${DAYS_SHOWN} days`
                      : `Show all ${RETENTION_DAYS} days`}
                    <Chevron />
                  </CollapsibleTrigger>
                </div>
              </>
            )}
          </Collapsible>
        )}
      </div>
      <p className="text-secondary-text text-[13px]">
        Times in WIB. Runs are kept {RETENTION_DAYS} days.
      </p>
    </ArchiveCard>
  )
}
