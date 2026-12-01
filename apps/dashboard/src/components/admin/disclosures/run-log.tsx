// The Disclosures page's runs by WIB day (lib/disclosure-run-log.ts): spec
// apinrdw/kumora#854, "Run log".
import { IconChevronDown } from "@tabler/icons-react"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle"
import { clientRuntime } from "@workspace/client"
import { type WibDate, wibDateAt } from "@workspace/relay"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Exit, Fiber } from "effect"
import { useEffect, useState } from "react"

import {
  ArchiveCard,
  RunStatus,
  StatusMark,
} from "@/components/admin/archive/archive-card"
import { KButton } from "@/components/k"
import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { kFocus } from "@/components/k/styles"
import {
  type LoggedDisclosureRun,
  type RunLogDay,
  runLogDays,
  type RunLogFilter,
} from "@/lib/disclosure-run-log"
import { count, dayLabel, wibClock } from "@/lib/format"
import { RETENTION_DAYS } from "@/server/archive/retention"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"

/** Reads the runs of the 30 days that aren't on a recent day. */
export type ReadOlderRuns = () => Effect.Effect<
  ReadonlyArray<DisclosureRunSummary>,
  LoaderError
>

const FILTERS: ReadonlyArray<{ value: RunLogFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "not-complete", label: "Not complete" },
]

interface OlderRead {
  // The last read that succeeded, and the last read that ended, named as
  // useOlderRuns names its reads.
  readonly runs: ReadonlyArray<DisclosureRunSummary> | undefined
  readonly ended: string | undefined
  readonly failed: boolean
}

// The older runs, read once asked for, and again when the recent days move
// on (`recentFrom`) or `ask` is called again. The last runs stay until new
// ones come.
function useOlderRead(recentFrom: WibDate, readOlder: ReadOlderRuns) {
  const [asked, setAsked] = useState(0)
  const [read, setRead] = useState<OlderRead>({
    runs: undefined,
    ended: undefined,
    failed: false,
  })
  const name = `${recentFrom} ${asked}`
  useEffect(() => {
    if (asked === 0) return
    const fiber = clientRuntime.runFork(
      Effect.exit(readOlder()).pipe(
        Effect.map((exit) =>
          setRead((last) =>
            Exit.isSuccess(exit)
              ? { runs: exit.value, ended: name, failed: false }
              : { runs: last.runs, ended: name, failed: true }
          )
        )
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [asked, name, readOlder])
  const ended = read.ended === name
  return {
    runs: read.runs,
    asked: asked > 0,
    ended,
    failed: ended && read.failed,
    ask: () => setAsked((last) => last + 1),
  }
}

// What shows of the older runs: none until a reader presses the one button
// under the days, named `label`, which then reads them, again should that
// fail, and hides them.
function useOlderRuns(recentFrom: WibDate, readOlder: ReadOlderRuns) {
  const [thirty, setThirty] = useState(false)
  const read = useOlderRead(recentFrom, readOlder)
  const held = thirty ? read.runs : undefined
  const shown = {
    runs: held ?? [],
    days: held === undefined ? RECENT_DAYS : RETENTION_DAYS,
  }
  if (!thirty)
    return {
      ...shown,
      state: "hidden" as const,
      label: `Show ${RETENTION_DAYS} days`,
      press: () => {
        setThirty(true)
        if (!read.asked || read.failed) read.ask()
      },
    }
  if (!read.ended)
    return {
      ...shown,
      state: "reading" as const,
      label: `Show ${RETENTION_DAYS} days`,
      press: () => {},
    }
  return read.failed
    ? {
        ...shown,
        state: "failed" as const,
        label: "Read again",
        press: read.ask,
      }
    : {
        ...shown,
        state: "shown" as const,
        label: `Show ${RECENT_DAYS} days`,
        press: () => setThirty(false),
      }
}

function Chevron() {
  return (
    <IconChevronDown
      aria-hidden
      stroke={1.75}
      className="mt-0.5 size-4 shrink-0 text-muted-foreground group-data-open:rotate-180 motion-safe:transition-transform"
    />
  )
}

function RunRow({
  logged: { run, budgetSpent, result },
}: {
  logged: LoggedDisclosureRun
}) {
  return (
    <li className="grid grid-cols-[2.75rem_minmax(0,1fr)] gap-x-3 py-1 text-[13px] leading-5 text-foreground @min-[40rem]:grid-cols-[2.75rem_10.5rem_minmax(0,1fr)]">
      <time dateTime={run.startedAt} className="num text-secondary-text">
        {Effect.runSync(wibClock(Date.parse(run.startedAt)))}
      </time>
      {budgetSpent ? (
        <StatusMark label="Partial, budget spent" className="text-neutral" />
      ) : (
        <RunStatus outcome={run.outcome} />
      )}
      <span className="num text-secondary-text col-start-2 min-w-0 [overflow-wrap:anywhere] @min-[40rem]:col-start-3">
        {result}
      </span>
    </li>
  )
}

// Decision: a page renders a list of stored rows through BoundedRows
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
function Rows({
  runs,
  bound,
}: {
  runs: ReadonlyArray<LoggedDisclosureRun>
  // The rows of the log's bound the days above leave.
  bound: number
}) {
  if (runs.length === 0) return null
  return (
    <BoundedRows rows={runs} bound={bound}>
      {(logged) => <RunRow key={logged.run.id} logged={logged} />}
    </BoundedRows>
  )
}

// Under a day's name, past its chevron.
const LIST = "flex flex-col px-2 pt-1 pl-8"

// What an open day shows: its runs, the quiet ones folded. Open, the fold
// lists every run in place of the others, so the day stays newest first.
function OpenDay({
  day: { runs, shown },
  name,
  bound,
  quietOpen,
  onQuietOpen,
}: {
  day: RunLogDay
  name: string
  bound: number
  quietOpen: boolean
  onQuietOpen: (open: boolean) => void
}) {
  const quiet = runs.length - shown.length
  if (quiet === 0)
    return (
      <ol className={LIST}>
        <Rows runs={runs} bound={bound} />
      </ol>
    )
  return (
    <Collapsible
      open={quietOpen}
      onOpenChange={(next) => onQuietOpen(next)}
      className="min-w-0"
    >
      {!quietOpen && shown.length > 0 && (
        <ol className={LIST}>
          <Rows runs={shown} bound={bound} />
        </ol>
      )}
      <CollapsiblePanel render={<ol />} className={LIST}>
        <Rows runs={runs} bound={bound} />
      </CollapsiblePanel>
      <CollapsibleTrigger
        className={cn(
          "text-secondary-text hover:bg-elevated group ml-6 inline-flex h-8 min-h-8 items-center gap-1.5 rounded-sm px-2 text-[13px] font-medium hover:text-foreground",
          kFocus,
          "focus-visible:-outline-offset-2"
        )}
      >
        {shown.length === 0
          ? Effect.runSync(count(quiet, "run", "runs"))
          : `${quiet} more`}
        , nothing new
        <span className="sr-only"> on {name}</span>
        <Chevron />
      </CollapsibleTrigger>
    </Collapsible>
  )
}

function DayName({
  name,
  day: { runsText, countsText },
}: {
  name: string
  day: RunLogDay
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-x-3 @min-[40rem]:flex-row @min-[40rem]:items-baseline">
      <span className="text-[13px] leading-5 font-semibold @min-[40rem]:w-24 @min-[40rem]:shrink-0">
        {name}
        <span className="sr-only">: </span>
      </span>
      <span className="num text-secondary-text text-[13px] leading-5 font-normal">
        {runsText}. {countsText}
      </span>
    </span>
  )
}

function Day({
  day,
  name,
  bound,
  open,
  onOpen,
  quietOpen,
  onQuietOpen,
}: {
  day: RunLogDay
  name: string
  bound: number
  open: boolean
  onOpen: (open: boolean) => void
  quietOpen: boolean
  onQuietOpen: (open: boolean) => void
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => onOpen(next)}
      className="w-full max-w-none min-w-0 px-3 py-2"
    >
      <h3>
        <CollapsibleTrigger
          aria-label={`${name}: ${day.runsText}. ${day.countsText}`}
          className={cn(
            "hover:bg-elevated group flex w-full flex-row-reverse items-start justify-end gap-2 rounded-sm px-2 py-1 text-left text-foreground",
            kFocus,
            "focus-visible:-outline-offset-2"
          )}
        >
          <DayName name={name} day={day} />
          <Chevron />
        </CollapsibleTrigger>
      </h3>
      {!open && day.problems.length > 0 && (
        <ol className={LIST}>
          <Rows runs={day.problems} bound={bound} />
        </ol>
      )}
      <CollapsiblePanel>
        <OpenDay
          day={day}
          name={name}
          bound={bound}
          quietOpen={quietOpen}
          onQuietOpen={onQuietOpen}
        />
      </CollapsiblePanel>
    </Collapsible>
  )
}

// A day under Not complete: every run the filter keeps.
function FilteredDay({
  day,
  name,
  bound,
}: {
  day: RunLogDay
  name: string
  bound: number
}) {
  return (
    <div className="px-5 py-3">
      <h3>
        <DayName name={name} day={day} />
      </h3>
      <ol className={cn(LIST, "px-0 pl-0")}>
        <Rows runs={day.problems} bound={bound} />
      </ol>
    </div>
  )
}

function Filter({
  filter,
  onFilter,
}: {
  filter: RunLogFilter
  onFilter: (filter: RunLogFilter) => void
}) {
  return (
    <ToggleGroup
      aria-label="Filter runs"
      deselectable={false}
      value={[filter]}
      onValueChange={([picked]) =>
        onFilter(FILTERS.find(({ value }) => value === picked)?.value ?? "all")
      }
      className="border-strong inline-flex max-w-full overflow-hidden rounded-sm border p-0"
    >
      {FILTERS.map(({ value, label }) => (
        <Toggle
          key={value}
          value={value}
          className={cn(
            "text-secondary-text hover:bg-elevated border-strong data-pressed:bg-selected m-0 h-8 rounded-none border-0 bg-transparent px-3 text-[13px] leading-[18px] font-medium not-first:border-l data-pressed:text-foreground",
            kFocus,
            // Inside the toggle, since the row clips what reaches past it.
            "focus-visible:-outline-offset-2"
          )}
        >
          {label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}

// Which days show, how the read of the older ones goes, and how long runs
// are kept.
function Span({
  older: { days, state, label, press },
}: {
  older: ReturnType<typeof useOlderRuns>
}) {
  const reading = state === "reading"
  return (
    <div className="flex flex-col items-start gap-3">
      {state === "failed" && (
        <p role="alert" className="text-down text-[13px] leading-5">
          Couldn't read the older runs.
        </p>
      )}
      <KButton
        variant="secondary"
        size="sm"
        aria-disabled={reading || undefined}
        aria-busy={reading || undefined}
        className="aria-disabled:cursor-progress aria-disabled:opacity-50"
        onClick={press}
      >
        {label}
      </KButton>
      <p className="text-secondary-text text-[13px]">
        <span role="status">
          {reading ? "Reading the older runs." : `The past ${days} days.`}
        </span>{" "}
        Times in WIB. Runs are kept {RETENTION_DAYS} days.
      </p>
    </div>
  )
}

/**
 * The disclosure runs by WIB day, newest first: `runs`, those of the recent
 * days from `recentFrom`, and the 30 days' others once a reader asks, read
 * with `readOlder`. `now` is when the page read the runs; its day starts
 * open. What is open stays open when the page is read again.
 */
export function DisclosureRunLog({
  runs,
  now,
  recentFrom,
  readOlder,
}: {
  // Newest first, as readOlder's.
  runs: ReadonlyArray<DisclosureRunSummary>
  now: string
  recentFrom: WibDate
  readOlder: ReadOlderRuns
}) {
  const today = Effect.runSync(wibDateAt(DateTime.makeUnsafe(now)))
  // A day that has begun since stays open past its midnight.
  const [openFrom] = useState(today)
  const [filter, setFilter] = useState<RunLogFilter>("all")
  // The days a reader opened or closed, and those whose quiet runs show.
  const [opened, setOpened] = useState<ReadonlyMap<WibDate, boolean>>(new Map())
  const [quiet, setQuiet] = useState<ReadonlyMap<WibDate, boolean>>(new Map())
  const older = useOlderRuns(recentFrom, readOlder)
  const logged = (of: ReadonlyArray<DisclosureRunSummary>) =>
    Effect.runSync(runLogDays(of, filter))
  // A read near midnight may overlap the recent days.
  const days = [
    ...logged(runs),
    ...logged(older.runs).filter(({ date }) => date < recentFrom),
  ]
  const rowsOf = ({ date, shown, problems, runs: all }: RunLogDay) => {
    if (filter !== "all" || !isOpen(date)) return problems
    return quiet.get(date) === true ? all : shown
  }
  const isOpen = (date: WibDate) => opened.get(date) ?? date >= openFrom
  // Each day's share of the rows the server renders: what the days before it
  // left.
  let left = ROWS_SHOWN
  const bounds = days.map((day) => {
    const bound = left
    left = Math.max(0, left - rowsOf(day).length)
    return bound
  })
  return (
    <ArchiveCard
      title="Run log"
      aside={<Filter filter={filter} onFilter={setFilter} />}
    >
      <div className="@container -mx-5 -mt-5 divide-y divide-border border-b border-border">
        {days.length === 0 ? (
          <p className="text-secondary-text p-5 text-sm leading-5">
            {runs.length + older.runs.length === 0
              ? `No run in the past ${older.days} days.`
              : `Every run of the past ${older.days} days is complete or only spent its budget.`}
          </p>
        ) : (
          days.map((day, index) => {
            const { date } = day
            const shared = {
              day,
              name: date === today ? "Today" : Effect.runSync(dayLabel(date)),
              bound: bounds[index] ?? 0,
            }
            return filter === "all" ? (
              <Day
                key={date}
                {...shared}
                open={isOpen(date)}
                onOpen={(open) =>
                  setOpened((last) => new Map(last).set(date, open))
                }
                quietOpen={quiet.get(date) === true}
                onQuietOpen={(open) =>
                  setQuiet((last) => new Map(last).set(date, open))
                }
              />
            ) : (
              <FilteredDay key={date} {...shared} />
            )
          })
        )}
      </div>
      <Span older={older} />
    </ArchiveCard>
  )
}
