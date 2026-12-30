// The Disclosures page's runs by WIB day (lib/disclosure-run-log.ts): spec
// apinrdw/kumora#854, "Run log".
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react"
import { useHydrated } from "@tanstack/react-router"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { clientRuntime } from "@workspace/client"
import { type WibDate, wibDateAt } from "@workspace/relay"
import type { LoaderError } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"
import { DateTime, Effect, Exit, Fiber } from "effect"
import { type ComponentProps, useEffect, useEffectEvent, useState } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { RunEnds } from "@/components/admin/archive/run-ends"
import { RunFilter } from "@/components/admin/archive/run-filter"
import {
  refreshFailed,
  useRefresh,
} from "@/components/admin/archive/use-live-page"
import { BoundedRows, ROWS_SHOWN } from "@/components/k/bounded-rows"
import { KButton } from "@/components/k/button"
import { kFocus } from "@/components/k/styles"
import { orSignInAgain } from "@/components/market-live/sign-in-again"
import {
  announcedRun,
  type LoggedRun,
  mergedRuns,
  RUN_NAMES,
  type RunLogDay,
  runLogDays,
  sinceDay,
  unfoldedRows,
} from "@/lib/disclosure-run-log"
import type { RunLogFilter } from "@/lib/run-log-filter"
import { count, dayLabel, wibClock } from "@/lib/format"
import { RETENTION_DAYS } from "@/server/archive/retention"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"
import type { AttachmentMigrationSummary } from "@/server/attachment-migration/run-result"
import type { OwnershipChangeSummary } from "@/server/ownership-changes/run-result"
import type { RegisterReportSummary } from "@/server/register-reports/run-result"

import {
  AttachmentMigrationRunDetail,
  DisclosureRunDetail,
  OwnershipChangeRunDetail,
  type ReadAttachmentMigrationRun,
  type ReadOwnershipChangeRun,
  type ReadDisclosureRun,
  type ReadRegisterReportRun,
  RegisterReportRunDetail,
} from "./run-detail"
import { LoggedRunOutcome } from "./run-outcome"

/** Reads the 30 days' runs that the page hasn't: `olderDisclosureRuns` in
 * server/disclosures/runs.ts says which. */
export type ReadOlderRuns = () => Effect.Effect<
  ReadonlyArray<DisclosureRunSummary>,
  LoaderError
>

const FILTERS = [
  { value: "all", label: "All" },
  { value: "not-complete", label: "Not complete" },
] as const satisfies ReadonlyArray<{ value: RunLogFilter; label: string }>

interface OlderRead {
  // The last read that succeeded, and the recent days' first when it did.
  readonly runs: ReadonlyArray<DisclosureRunSummary> | undefined
  readonly recentFrom: WibDate | undefined
  // The last one asked for that ended, by its number, and whether it failed.
  readonly ended: number
  readonly failed: boolean
}

// The older runs, read once asked for, and again when `ask` is called again.
// Once the recent days move on (`recentFrom`) they are refreshed, which says
// nothing: the last read holds the day that left (server/disclosures/runs.ts).
function useOlderRead(recentFrom: WibDate, readOlder: ReadOlderRuns) {
  const [asked, setAsked] = useState(0)
  const [read, setRead] = useState<OlderRead>({
    runs: undefined,
    recentFrom: undefined,
    ended: 0,
    failed: false,
  })
  const onRead = useEffectEvent((runs: ReadonlyArray<DisclosureRunSummary>) =>
    setRead({ runs, recentFrom, ended: asked, failed: false })
  )
  useEffect(() => {
    if (asked === 0) return
    const fiber = clientRuntime.runFork(
      Effect.exit(orSignInAgain(readOlder())).pipe(
        Effect.map((exit) =>
          Exit.isSuccess(exit)
            ? onRead(exit.value)
            : setRead((last) => ({ ...last, ended: asked, failed: true }))
        )
      )
    )
    return () => {
      clientRuntime.runFork(Fiber.interrupt(fiber))
    }
  }, [asked, readOlder])
  useRefresh(read.runs !== undefined && read.recentFrom !== recentFrom, () =>
    readOlder().pipe(
      Effect.map((runs) =>
        setRead({ runs, recentFrom, ended: asked, failed: false })
      ),
      Effect.catchCause((cause) => refreshFailed("Older runs", cause))
    )
  )
  const ended = read.ended === asked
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

// Which runs are open, kept by the log: a row unmounts when its day or that
// day's quiet runs fold, and when the filter changes.
interface OpenRuns {
  readonly keys: ReadonlySet<string>
  readonly onOpen: (key: string, open: boolean) => void
  readonly read: ReadDisclosureRun
  readonly readRegisterReport: ReadRegisterReportRun
  readonly readAttachmentMigration: ReadAttachmentMigrationRun
  readonly readOwnershipChange: ReadOwnershipChangeRun
}

function RunRow({
  logged: { run, key, budgetSpent, result },
  openRuns,
}: {
  logged: LoggedRun
  openRuns: OpenRuns
}) {
  const hydrated = useHydrated()
  return (
    <Collapsible
      open={openRuns.keys.has(key)}
      onOpenChange={(open) => openRuns.onOpen(key, open)}
      disabled={!hydrated}
      className="w-full max-w-none min-w-0"
      render={<li />}
    >
      <CollapsibleTrigger
        className={cn(
          "group hover:bg-elevated grid min-h-0 w-full grid-cols-[1rem_2.75rem_minmax(0,1fr)] items-start justify-start gap-x-3 rounded-sm px-2 py-1 text-left text-[13px] leading-5 font-normal text-foreground @min-[40rem]:grid-cols-[1rem_2.75rem_10.5rem_minmax(0,1fr)]",
          // Not dimmed until it hydrates: most of a row is for reading.
          "data-disabled:cursor-default data-disabled:opacity-100",
          kFocus,
          "focus-visible:-outline-offset-2"
        )}
      >
        <IconChevronRight
          aria-hidden
          stroke={1.75}
          className="mt-0.5 size-4 text-muted-foreground group-data-open:rotate-90 motion-safe:transition-transform"
        />
        <time dateTime={run.startedAt} className="num text-secondary-text">
          {Effect.runSync(wibClock(Date.parse(run.startedAt)))}
        </time>{" "}
        <LoggedRunOutcome outcome={run.outcome} budgetSpent={budgetSpent} />{" "}
        <span className="num text-secondary-text col-start-3 min-w-0 [overflow-wrap:anywhere] @min-[40rem]:col-start-4">
          {run.kind !== "archive" && `${RUN_NAMES[run.kind]}: `}
          {result}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        {run.kind === "archive" && (
          <DisclosureRunDetail run={run} load={openRuns.read} />
        )}
        {run.kind === "parse-register-report" && (
          <RegisterReportRunDetail
            run={run}
            load={openRuns.readRegisterReport}
          />
        )}
        {run.kind === "parse-ownership-change" && (
          <OwnershipChangeRunDetail
            run={run}
            load={openRuns.readOwnershipChange}
          />
        )}
        {run.kind === "migrate-attachments" && (
          <AttachmentMigrationRunDetail
            run={run}
            load={openRuns.readAttachmentMigration}
          />
        )}
      </CollapsiblePanel>
    </Collapsible>
  )
}

// Decision: a page renders a list of stored rows through BoundedRows
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
function Rows({
  runs,
  bound,
  openRuns,
}: {
  runs: ReadonlyArray<LoggedRun>
  // The rows of the log's bound the days above leave.
  bound: number
  openRuns: OpenRuns
}) {
  if (runs.length === 0) return null
  return (
    <BoundedRows rows={runs} bound={bound}>
      {(logged) => (
        <RunRow key={logged.key} logged={logged} openRuns={openRuns} />
      )}
    </BoundedRows>
  )
}

// Under a day's name, past its chevron once a row's own padding is added.
const LIST = "flex flex-col pt-1 pl-6"

// What an open day shows: its runs, the quiet ones folded. Open, the fold
// lists every run in place of the others, so the day stays newest first.
function OpenDay({
  day: { runs, shown },
  name,
  bound,
  openRuns,
  quietOpen,
  onQuietOpen,
}: {
  day: RunLogDay
  name: string
  bound: number
  openRuns: OpenRuns
  quietOpen: boolean
  onQuietOpen: (open: boolean) => void
}) {
  const quiet = runs.length - shown.length
  const unfolded = quietOpen && quiet > 0
  // The same elements with quiet runs or without: the day's first one, as a
  // refresh may bring, leaves the rows and the focus where they are.
  return (
    <Collapsible
      open={unfolded}
      onOpenChange={(next) => onQuietOpen(next)}
      className="min-w-0"
    >
      {!unfolded && shown.length > 0 && (
        <ol className={LIST}>
          <Rows runs={shown} bound={bound} openRuns={openRuns} />
        </ol>
      )}
      {quiet > 0 && (
        <>
          <CollapsiblePanel render={<ol />} className={LIST}>
            <Rows runs={runs} bound={bound} openRuns={openRuns} />
          </CollapsiblePanel>
          <CollapsibleTrigger
            className={cn(
              "num text-secondary-text hover:bg-elevated group ml-6 inline-flex h-8 min-h-8 items-center gap-1.5 rounded-sm px-2 text-[13px] font-medium hover:text-foreground",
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
        </>
      )}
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
  openRuns,
  open,
  onOpen,
  quietOpen,
  onQuietOpen,
}: {
  day: RunLogDay
  name: string
  bound: number
  openRuns: OpenRuns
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
          <Rows runs={day.problems} bound={bound} openRuns={openRuns} />
        </ol>
      )}
      <CollapsiblePanel>
        <OpenDay
          day={day}
          name={name}
          bound={bound}
          openRuns={openRuns}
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
  openRuns,
}: {
  day: RunLogDay
  name: string
  bound: number
  openRuns: OpenRuns
}) {
  return (
    <div className="px-5 py-3">
      <h3>
        <DayName name={name} day={day} />
      </h3>
      <ol className={cn(LIST, "-mx-2 pl-0")}>
        <Rows runs={day.problems} bound={bound} openRuns={openRuns} />
      </ol>
    </div>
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

// Each day's share of the rows the server renders: what the days before it
// left.
const boundsOf = (rows: ReadonlyArray<ReadonlyArray<LoggedRun>>) =>
  Effect.sync(() => {
    const bounds: Array<number> = []
    let left = ROWS_SHOWN
    for (const ofDay of rows) {
      bounds.push(left)
      left = Math.max(0, left - ofDay.length)
    }
    return bounds
  })

// What the log says with no day to show: that it has no run, or that its
// filter leaves none.
function NoDays({ none, days }: { none: boolean; days: number }) {
  return (
    <p className="text-secondary-text p-5 text-sm leading-5">
      {none
        ? `No run in the past ${days} days.`
        : `Every run of the past ${days} days is complete or only spent its budget.`}
    </p>
  )
}

// The runs the log has, both kinds of them, by day, and the read of the older
// ones.
function useLogDays({
  runs,
  registerReportRuns,
  migrationRuns,
  ownershipChangeRuns,
  recentFrom,
  readOlder,
}: Pick<
  ComponentProps<typeof DisclosureRunLog>,
  "runs" | "recentFrom" | "readOlder"
> & {
  registerReportRuns: ReadonlyArray<RegisterReportSummary>
  migrationRuns: ReadonlyArray<AttachmentMigrationSummary>
  ownershipChangeRuns: ReadonlyArray<OwnershipChangeSummary>
}) {
  const older = useOlderRuns(recentFrom, readOlder)
  const reports = Effect.runSync(sinceDay(registerReportRuns, recentFrom))
  const migrations = Effect.runSync(sinceDay(migrationRuns, recentFrom))
  const changes = Effect.runSync(sinceDay(ownershipChangeRuns, recentFrom))
  const recentRuns = Effect.runSync(
    mergedRuns(runs, reports.since, migrations.since, changes.since)
  )
  const thirty = older.days !== RECENT_DAYS
  const olderRuns = Effect.runSync(
    mergedRuns(
      older.runs,
      thirty ? reports.before : [],
      thirty ? migrations.before : [],
      thirty ? changes.before : []
    )
  )
  const daysOf = (kept: RunLogFilter, holds: ReadonlySet<string>) => [
    ...Effect.runSync(runLogDays(recentRuns, kept, holds)),
    // A read near midnight may overlap the recent days.
    ...Effect.runSync(runLogDays(olderRuns, kept, holds)).filter(
      ({ date }) => date < recentFrom
    ),
  ]
  return {
    older,
    recentRuns,
    empty: recentRuns.length + olderRuns.length === 0,
    daysOf,
  }
}

/**
 * The disclosure runs by WIB day, newest first: `runs`, those of the recent
 * days from `recentFrom`, and the 30 days' others once a reader asks, read
 * with `readOlder`. The register-report parse runs (`registerReports`),
 * ownership-change parse runs (`ownershipChanges`) and attachment migration
 * runs (`attachmentMigrations`) of the same days are among them. An opened
 * run's record is read with `readRun`, or its kind's `read`. `now` is
 * when the page read the runs; its day starts open. What is open stays open
 * when the page is read again. The page holds the `filter`, in its URL.
 */
export function DisclosureRunLog({
  runs,
  registerReports,
  ownershipChanges,
  attachmentMigrations,
  now,
  recentFrom,
  readOlder,
  readRun,
  filter,
  onFilter,
}: {
  // Newest first, as readOlder's.
  runs: ReadonlyArray<DisclosureRunSummary>
  // The register-report parse runs of the 30 days, newest first, and how
  // an opened one's record is read.
  registerReports: {
    readonly runs: ReadonlyArray<RegisterReportSummary>
    readonly read: ReadRegisterReportRun
  }
  // The ownership-change parse runs of the 30 days, newest first, and how
  // an opened one's record is read.
  ownershipChanges: {
    readonly runs: ReadonlyArray<OwnershipChangeSummary>
    readonly read: ReadOwnershipChangeRun
  }
  // The attachment migration runs of the 30 days, newest first, and how
  // an opened one's record is read.
  attachmentMigrations: {
    readonly runs: ReadonlyArray<AttachmentMigrationSummary>
    readonly read: ReadAttachmentMigrationRun
  }
  now: string
  recentFrom: WibDate
  readOlder: ReadOlderRuns
  // Stable: a new one reads the open runs again.
  readRun: ReadDisclosureRun
  filter: RunLogFilter
  onFilter: (filter: RunLogFilter) => void
}) {
  const today = Effect.runSync(wibDateAt(DateTime.makeUnsafe(now)))
  // A day that has begun since stays open past its midnight.
  const [openFrom] = useState(today)
  // The days a reader opened or closed, and those whose quiet runs show.
  const [opened, setOpened] = useState<ReadonlyMap<WibDate, boolean>>(new Map())
  const [quiet, setQuiet] = useState<ReadonlyMap<WibDate, boolean>>(new Map())
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set())
  // Those opened while they showed: a running one that ends quiet, or out of
  // Not complete, keeps its row until its day or the filter changes.
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set())
  // The filter they were held under.
  const [heldUnder, setHeldUnder] = useState(filter)
  const { older, recentRuns, empty, daysOf } = useLogDays({
    runs,
    registerReportRuns: registerReports.runs,
    migrationRuns: attachmentMigrations.runs,
    ownershipChangeRuns: ownershipChanges.runs,
    recentFrom,
    readOlder,
  })
  const days = daysOf(filter, held)
  const isOpen = (date: WibDate) => opened.get(date) ?? date >= openFrom
  // Of `keys`, those of `day` that show without unfolding its quiet runs.
  const showing = (
    day: RunLogDay,
    kept: RunLogFilter,
    open: boolean,
    keys: ReadonlySet<string>
  ) =>
    Effect.runSync(unfoldedRows(day, kept, open))
      .map(({ key }) => key)
      .filter((key) => keys.has(key))
  const openRuns: OpenRuns = {
    keys: openKeys,
    onOpen: (key, open) => {
      const next = new Set(openKeys)
      if (open) next.add(key)
      else next.delete(key)
      setOpenKeys(next)
      const showed = days.flatMap((day) =>
        showing(day, filter, isOpen(day.date), new Set([key]))
      )
      if (open) setHeld(new Set([...held, ...showed]))
    },
    read: readRun,
    readRegisterReport: registerReports.read,
    readAttachmentMigration: attachmentMigrations.read,
    readOwnershipChange: ownershipChanges.read,
  }
  // A day's fold holds what is open as if it had just opened.
  const onDayOpen = ({ date, runs: all }: RunLogDay, open: boolean) => {
    setOpened(new Map(opened).set(date, open))
    const ofDay = new Set(all.map(({ key }) => key))
    const unheld = daysOf(filter, new Set()).filter((day) => day.date === date)
    setHeld(
      new Set([
        ...[...held].filter((key) => !ofDay.has(key)),
        ...unheld.flatMap((day) => showing(day, filter, open, openKeys)),
      ])
    )
  }
  // So does another filter, whatever picked it.
  if (heldUnder !== filter) {
    setHeldUnder(filter)
    setHeld(
      new Set(
        daysOf(filter, new Set()).flatMap((day) =>
          showing(day, filter, isOpen(day.date), openKeys)
        )
      )
    )
  }
  const rowsOf = (day: RunLogDay) =>
    filter === "all" && isOpen(day.date) && quiet.get(day.date) === true
      ? day.runs
      : Effect.runSync(unfoldedRows(day, filter, isOpen(day.date)))
  const bounds = Effect.runSync(boundsOf(days.map(rowsOf)))
  return (
    <>
      <ArchiveCard
        title="Run log"
        aside={
          <RunFilter options={FILTERS} filter={filter} onFilter={onFilter} />
        }
      >
        <div className="@container -mx-5 -mt-5 divide-y divide-border border-b border-border">
          {days.length === 0 ? (
            <NoDays none={empty} days={older.days} />
          ) : (
            days.map((day, index) => {
              const { date } = day
              const shared = {
                day,
                name: date === today ? "Today" : Effect.runSync(dayLabel(date)),
                bound: bounds[index] ?? 0,
                openRuns,
              }
              return filter === "all" ? (
                <Day
                  key={date}
                  {...shared}
                  open={isOpen(date)}
                  onOpen={(open) => onDayOpen(day, open)}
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
      <RunEnds
        runs={Effect.runSync(Effect.forEach(recentRuns, announcedRun))}
      />
    </>
  )
}
