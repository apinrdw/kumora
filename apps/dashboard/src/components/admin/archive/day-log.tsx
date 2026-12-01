// An archive's runs of the past 30 days by WIB day (lib/day-log.ts). The
// archive passes its runs, worded in its own terms.
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react"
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
import { type ComponentProps, type ReactNode, useState } from "react"

import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import {
  DayLogFilter,
  type DayLogRun,
  type DaySpan,
  daySpans,
  type LoggedDay,
  loggedDays,
  dayLogKey,
  type ScheduledLogRun,
  spanKeys,
} from "@/lib/day-log"
import { count, dayLabel, shortDay, wibClock } from "@/lib/format"
import { RETENTION_DAYS } from "@/server/archive/retention"

import { ArchiveCard, RunStatus } from "./archive-card"
import { RunEnds } from "./run-ends"

const FILTER_LABEL = {
  all: "All",
  archive: "Archive",
  parse: "Parse",
  "not-complete": "Not complete",
} as const satisfies Record<DayLogFilter, string>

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

// A row's columns: its chevron, time, name, outcome and result.
const ROW =
  "grid grid-cols-[1rem_3rem_minmax(0,1fr)_auto] items-start gap-x-3 py-1.5 text-[13px] leading-5 @min-[44rem]:grid-cols-[1rem_3rem_12rem_6rem_minmax(0,1fr)]"

function Chevron() {
  return (
    <IconChevronDown
      aria-hidden
      stroke={1.75}
      className="size-4 group-data-open:rotate-180"
    />
  )
}

// Which runs are open, kept by the log: a row unmounts when its day folds or
// the filter changes.
interface OpenRuns {
  readonly has: (run: DayLogRun) => boolean
  readonly onOpen: (run: DayLogRun, open: boolean) => void
  // An open run's detail.
  readonly detail: (run: DayLogRun) => ReactNode
}

function RunRow({ run, openRuns }: { run: DayLogRun; openRuns: OpenRuns }) {
  const hydrated = useHydrated()
  return (
    <Collapsible
      open={openRuns.has(run)}
      onOpenChange={(open) => openRuns.onOpen(run, open)}
      disabled={!hydrated}
      render={<li />}
    >
      <CollapsibleTrigger
        className={cn(
          ROW,
          "group hover:bg-elevated w-full rounded-sm text-left font-normal text-foreground",
          // Not dimmed until it hydrates: most of a row is for reading.
          "data-disabled:cursor-default data-disabled:opacity-100",
          kFocus
        )}
      >
        <IconChevronRight
          aria-hidden
          stroke={1.75}
          className="mt-0.5 size-4 text-muted-foreground group-data-open:rotate-90"
        />
        <time dateTime={run.startedAt} className="num text-secondary-text">
          {Effect.runSync(wibClock(Date.parse(run.startedAt)))}
        </time>{" "}
        <span>{run.name}</span> <RunStatus outcome={run.outcome} />{" "}
        <span className="text-secondary-text col-span-2 col-start-3 [overflow-wrap:anywhere] @min-[44rem]:col-span-1 @min-[44rem]:col-start-5">
          {run.result}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>{openRuns.detail(run)}</CollapsiblePanel>
    </Collapsible>
  )
}

// Decision: a page renders a list of stored rows through BoundedRows
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
function Runs({
  runs,
  bound,
  openRuns,
}: {
  runs: ReadonlyArray<DayLogRun>
  // The rows of the log's bound the days above leave.
  bound: number
  openRuns: OpenRuns
}) {
  return (
    <BoundedRows rows={runs} bound={bound}>
      {(run) => (
        <RunRow
          key={Effect.runSync(dayLogKey(run))}
          run={run}
          openRuns={openRuns}
        />
      )}
    </BoundedRows>
  )
}

// A heading column and the runs beside it, the heading above on a phone.
const DAY =
  "grid grid-cols-[minmax(0,1fr)] gap-x-4 gap-y-1 px-5 py-3 @min-[44rem]:grid-cols-[6.5rem_minmax(0,1fr)]"
const DAY_HEADING = "py-1.5 text-[13px] leading-5 font-semibold"

// Quiet days next to each other, newest first, as one line until it opens.
// One alone reads as any day.
function QuietDays({
  days,
  bound,
  open,
  onOpen,
  openRuns,
}: {
  days: DaySpan["days"]
  bound: number
  open: boolean
  onOpen: (open: boolean) => void
  openRuns: OpenRuns
}) {
  const hydrated = useHydrated()
  const [newest] = days
  const oldest = days.at(-1) ?? newest
  const one = days.length === 1
  const label = one
    ? Effect.runSync(dayLabel(newest.date))
    : `${Effect.runSync(shortDay(oldest.date))} to ${Effect.runSync(shortDay(newest.date))}`
  const runs = Effect.runSync(
    count(
      days.reduce((sum, day) => sum + day.runs.length, 0),
      "run",
      "runs"
    )
  )
  return (
    <div className={DAY}>
      <h3 className={cn(DAY_HEADING, "text-balance")}>{label}</h3>
      <Collapsible
        open={open}
        onOpenChange={(next) => onOpen(next)}
        disabled={!hydrated}
        className="min-w-0"
      >
        <CollapsiblePanel>
          {days.map((day) => (
            <div key={day.date} className={one ? undefined : "pb-2"}>
              {!one && (
                <h4 className="py-1.5 text-xs leading-5 text-muted-foreground">
                  {Effect.runSync(dayLabel(day.date))}
                </h4>
              )}
              <ol>
                <Runs runs={day.runs} bound={bound} openRuns={openRuns} />
              </ol>
            </div>
          ))}
        </CollapsiblePanel>
        <CollapsibleTrigger className={cn(TRIGGER, "-ml-2")}>
          {one ? runs : `${days.length} days, ${runs}`}, nothing new
          <span className="sr-only">
            {" "}
            {one ? "on" : "from"} {label}
          </span>
          <Chevron />
        </CollapsibleTrigger>
      </Collapsible>
    </div>
  )
}

function ScheduledRows({ runs }: { runs: ReadonlyArray<ScheduledLogRun> }) {
  return (
    <ol aria-label="Still to come">
      {runs.map(({ name, at }) => (
        <li key={`${name}/${at}`} className={cn(ROW, "text-secondary-text")}>
          <time dateTime={at} className="num col-start-2">
            {Effect.runSync(wibClock(Date.parse(at)))}
          </time>{" "}
          <span>{name}</span>{" "}
          <span className="text-muted-foreground">Scheduled</span>
        </li>
      ))}
    </ol>
  )
}

function Day({
  day: { date, today, scheduled, runs, shown },
  bound,
  open,
  onOpen,
  openRuns,
}: {
  day: LoggedDay
  bound: number
  // Whether its quiet runs show.
  open: boolean
  onOpen: (open: boolean) => void
  openRuns: OpenRuns
}) {
  const hydrated = useHydrated()
  const label = Effect.runSync(dayLabel(date))
  const quiet = runs.length - shown.length
  return (
    <div className={DAY}>
      <h3 className={DAY_HEADING}>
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
        {scheduled.length > 0 && <ScheduledRows runs={scheduled} />}
        {/* Open, the panel lists every run in place of those always shown,
            so the day stays newest first. */}
        {!open && shown.length > 0 && (
          <ol>
            <Runs runs={shown} bound={bound} openRuns={openRuns} />
          </ol>
        )}
        {quiet > 0 && (
          <>
            <CollapsiblePanel render={<ol />}>
              <Runs runs={runs} bound={bound} openRuns={openRuns} />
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

// The days past the first 7, and what shows them.
function OlderDays({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <>
      <CollapsiblePanel className="divide-y divide-border">
        {children}
      </CollapsiblePanel>
      <div className="px-5 pt-3">
        <CollapsibleTrigger className={cn(TRIGGER, "-ml-2")}>
          {open ? `Show ${DAYS_SHOWN} days` : `Show all ${RETENTION_DAYS} days`}
          <Chevron />
        </CollapsibleTrigger>
      </div>
    </>
  )
}

// `set` with `keys` in it or not.
const toggled = <Key,>(
  set: ReadonlySet<Key>,
  keys: ReadonlyArray<Key>,
  held: boolean
) =>
  Effect.sync((): ReadonlySet<Key> => {
    const next = new Set(set)
    for (const key of keys)
      if (held) next.add(key)
      else next.delete(key)
    return next
  })

// The keys of the runs that show without unfolding their day.
const shownKeys = Effect.fnUntraced(function* (days: ReadonlyArray<LoggedDay>) {
  return new Set(
    yield* Effect.forEach(
      days.flatMap(({ shown }) => shown),
      dayLogKey
    )
  )
})

function LogFilter({
  filter,
  onFilter,
}: {
  filter: DayLogFilter
  onFilter: (filter: DayLogFilter) => void
}) {
  const hydrated = useHydrated()
  return (
    <ToggleGroup
      aria-label="Filter runs"
      deselectable={false}
      disabled={!hydrated}
      value={[filter]}
      onValueChange={([picked]) =>
        onFilter(DayLogFilter.literals.find((each) => each === picked) ?? "all")
      }
      className="border-strong inline-flex max-w-full overflow-hidden rounded-sm border p-0"
    >
      {DayLogFilter.literals.map((each) => (
        <Toggle
          key={each}
          value={each}
          className={cn(
            "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-8 cursor-pointer rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium not-first:border-l data-pressed:text-foreground",
            kFocus,
            // Inside the toggle, since the row clips what reaches past it.
            "focus-visible:-outline-offset-2"
          )}
        >
          {FILTER_LABEL[each]}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}

const NONE: ReadonlySet<string> = new Set()

// The days the filter shows, and which of their runs are open.
function useLoggedRuns({
  runs,
  scheduled,
  today,
  filter,
  detail,
}: Pick<
  ComponentProps<typeof DayLog>,
  "runs" | "scheduled" | "today" | "filter" | "detail"
>) {
  // The open runs, by key, so they stay open over the same changes.
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set())
  // Those opened while they showed: a running one that ends out of the
  // filter, or quiet, keeps its row until the filter changes.
  const [held, setHeld] = useState({ filter, keys: NONE })
  if (held.filter !== filter) {
    const shown = Effect.runSync(
      Effect.flatMap(loggedDays(runs, filter, today, NONE, []), shownKeys)
    )
    setHeld({
      filter,
      keys: new Set([...openKeys].filter((key) => shown.has(key))),
    })
  }
  const days = Effect.runSync(
    loggedDays(runs, filter, today, held.keys, scheduled)
  )
  const openRuns: OpenRuns = {
    has: (run) => openKeys.has(Effect.runSync(dayLogKey(run))),
    onOpen: (run, open) => {
      const key = Effect.runSync(dayLogKey(run))
      setOpenKeys(Effect.runSync(toggled(openKeys, [key], open)))
      if (open && Effect.runSync(shownKeys(days)).has(key))
        setHeld({ filter, keys: new Set([...held.keys, key]) })
    },
    detail,
  }
  return { days, openRuns }
}

// A key for each quiet day's span that it keeps as days leave it, past the 30,
// and join it, past midnight, so what is open in it and focused stays.
function useSpanKeys(spans: ReadonlyArray<DaySpan>) {
  const [before, setBefore] = useState(() =>
    Effect.runSync(spanKeys(spans, new Map()))
  )
  const keys = Effect.runSync(spanKeys(spans, before))
  if (
    keys.size !== before.size ||
    [...keys].some(([date, key]) => before.get(date) !== key)
  )
    setBefore(keys)
  return keys
}

// The earlier days whose quiet runs show, by date, so they stay open over a
// filter, over fewer days and when the page reloads its data. A day that joins
// an open span is open too, and stays so once the others leave.
function useOpenDays(spans: ReadonlyArray<DaySpan>) {
  const [openDays, setOpenDays] = useState<ReadonlySet<WibDate>>(new Set())
  const onOpen = (dates: ReadonlyArray<WibDate>, open: boolean) =>
    setOpenDays(Effect.runSync(toggled(openDays, dates, open)))
  const joined = spans
    .filter(
      ({ quiet, days }) => quiet && days.some(({ date }) => openDays.has(date))
    )
    .flatMap(({ days }) => days.map(({ date }) => date))
    .filter((date) => !openDays.has(date))
  if (joined.length > 0) onOpen(joined, true)
  return { openDays, onOpen }
}

/**
 * The runs of the past 30 days, newest first, by WIB day: `today` in full,
 * under its `scheduled` runs, an earlier day's quiet runs folded, 7 days
 * first. A filter shows every run it keeps. With `foldQuietDays`, quiet days
 * next to each other fold to one line and all 30 days show.
 */
export function DayLog({
  runs,
  scheduled,
  today,
  filter,
  onFilter,
  detail,
  foldQuietDays = false,
}: {
  // Newest first.
  runs: ReadonlyArray<DayLogRun>
  // Today's runs still to come, the latest first.
  scheduled: ReadonlyArray<ScheduledLogRun>
  today: WibDate
  // The page's URL holds it.
  filter: DayLogFilter
  onFilter: (filter: DayLogFilter) => void
  // What opening a run shows.
  detail: (run: DayLogRun) => ReactNode
  foldQuietDays?: boolean
}) {
  const hydrated = useHydrated()
  const [allDays, setAllDays] = useState(false)
  const { days, openRuns } = useLoggedRuns({
    runs,
    scheduled,
    today,
    filter,
    detail,
  })
  const newest =
    filter === "all" && !foldQuietDays ? days.slice(0, DAYS_SHOWN) : days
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
      onOpen={(open) => onOpen([day.date], open)}
      openRuns={openRuns}
    />
  )
  const spans = Effect.runSync(daySpans(newest, foldQuietDays))
  const keys = useSpanKeys(spans)
  const { openDays, onOpen } = useOpenDays(spans)
  const spanOf = ({ quiet, days: spanned }: DaySpan) => {
    const [first] = spanned
    const index = days.indexOf(first)
    if (!quiet) return dayOf(first, index)
    const dates = spanned.map(({ date }) => date)
    return (
      <QuietDays
        key={keys.get(first.date)}
        days={spanned}
        bound={bounds[index] ?? 0}
        open={dates.some((date) => openDays.has(date))}
        onOpen={(open) => onOpen(dates, open)}
        openRuns={openRuns}
      />
    )
  }
  return (
    <ArchiveCard
      title="Day log"
      aside={<LogFilter filter={filter} onFilter={onFilter} />}
    >
      <RunEnds runs={runs} />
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
            {spans.map(spanOf)}
            {older.length > 0 && (
              <OlderDays open={allDays}>
                {older.map((day, index) => dayOf(day, newest.length + index))}
              </OlderDays>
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
