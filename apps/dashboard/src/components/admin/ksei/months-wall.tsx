// The KSEI archive's months wall (spec apinrdw/kumora#836, "The wall"): every
// month since November 2018, both KSEI report kinds in one mark each, with
// the selected month's panel, and Deep backfill beside the gaps it fills.
import { IconHistory } from "@tabler/icons-react"
import { createParts } from "@ui-sdk/react/primitive"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useId, useState } from "react"

import { RunStatus } from "@/components/admin/archive/archive-card"
import { RunArchiveButton } from "@/components/admin/archive/last-run-card"
import { MarkLegend } from "@/components/admin/archive/month-grid"
import { InProgressNote, QUIET } from "@/components/admin/archive/row-action"
import { kFocus } from "@/components/k/styles"
import { byteSize, count, datedTime } from "@/lib/format"
import { deepBackfillKseiFn } from "@/server/admin/ksei.functions"
import type { RunOutcome } from "@/server/archive/run"
import type {
  CoverageMonth,
  KseiCoverage,
  KseiMonth,
} from "@/server/ksei/coverage"
import { KIND_LABEL, KseiReportKind } from "@/server/ksei/kind"

import { type DeepBackfill, MonthPanel } from "./month-panel"
import { wallGrid } from "./wall-grid"
import { LEGEND, MONTH_STATE, monthLabel, monthName } from "./wall-marks"

const { Root: Grid, Month: MonthButton } = createParts(wallGrid, {
  root: "table",
  month: "button",
})

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  Effect.runSync(monthName(`2026-${String(i + 1).padStart(2, "0")}`)).replace(
    " 2026",
    ""
  )
)

const monthsOf = Effect.fnUntraced(function* ({ years }: KseiCoverage) {
  return years.flatMap(({ months }) => months.filter((month) => month !== null))
})

function Marks({ month: { kinds } }: { month: CoverageMonth }) {
  return KseiReportKind.literals.map((kind) => {
    const { className, Icon } = MONTH_STATE[kinds[kind].state]
    return (
      <span
        key={kind}
        aria-hidden
        className={cn(
          "flex h-3.5 w-full items-center justify-center rounded-[3px] border @2xl:h-4 min-[3200px]:@2xl:h-6.5",
          className
        )}
      >
        {Icon && (
          <Icon className="size-2.5 min-[3200px]:size-3.5" stroke={2.5} />
        )}
      </span>
    )
  })
}

function Wall({
  coverage,
  selected,
  onSelect,
}: {
  coverage: KseiCoverage
  selected: string
  onSelect: (month: string) => void
}) {
  return (
    <Grid
      selected={selected}
      onSelect={onSelect}
      aria-label="Months archived and parsed"
      className="w-full table-fixed border-separate border-spacing-0"
    >
      <thead>
        <tr>
          <th scope="col" className="w-9 @2xl:w-12">
            <span className="sr-only">Year</span>
          </th>
          {MONTHS.map((month) => (
            <th
              key={month}
              scope="col"
              className="text-secondary-text h-7 text-center text-xs font-medium"
            >
              <span className="sr-only">{month}</span>
              <span aria-hidden className="@2xl:hidden">
                {month.slice(0, 1)}
              </span>
              <span aria-hidden className="hidden @2xl:inline">
                {month.slice(0, 3)}
              </span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {[...coverage.years].reverse().map(({ year, months }) => (
          <tr key={year}>
            <th
              scope="row"
              className="num text-secondary-text text-left text-xs font-semibold"
            >
              {year}
            </th>
            {MONTHS.map((name, i) => {
              const month = months[i] ?? null
              const label = month && Effect.runSync(monthLabel(month))
              return (
                <td key={name} className="p-px @2xl:p-0.5">
                  {month !== null && label !== null && (
                    <MonthButton
                      value={month.month}
                      aria-label={label}
                      title={label}
                      className={cn(
                        "hover:bg-elevated aria-pressed:bg-selected flex min-h-6 w-full min-w-6 cursor-pointer flex-col gap-0.5 rounded-sm border border-transparent p-px transition-colors aria-pressed:border-ring motion-reduce:transition-none @2xl:p-0.5",
                        kFocus
                      )}
                    >
                      <Marks month={month} />
                    </MonthButton>
                  )}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </Grid>
  )
}

// The counts' states, in the order they read.
const COUNTED = [
  ["held", (month: KseiMonth) => "versions" in month],
  ["not found", ({ state }: KseiMonth) => state === "not-found"],
  ["never looked for", ({ state }: KseiMonth) => state === "never-looked-for"],
] as const

function Counts({ coverage }: { coverage: KseiCoverage }) {
  const months = Effect.runSync(monthsOf(coverage))
  return (
    <ul aria-label="Months per kind" className="flex flex-col">
      {KseiReportKind.literals.map((kind) => (
        <li key={kind}>
          {KIND_LABEL[kind]}:{" "}
          {COUNTED.map(([label, counted]) => ({
            label,
            n: months.filter(({ kinds }) => counted(kinds[kind])).length,
          }))
            .filter(({ label, n }) => n > 0 || label === "held")
            .map(({ label, n }) => `${n} ${label}`)
            .join(", ")}
          .
        </li>
      ))}
    </ul>
  )
}

/** The last Deep backfill to end. */
type DeepEnd =
  | { readonly finishedAt: string | null; readonly outcome: RunOutcome }
  | undefined

function LastDeepBackfill({ end }: { end: DeepEnd }) {
  if (end === undefined) return <p>No Deep backfill has run yet.</p>
  return (
    <p className="flex flex-wrap items-center gap-x-2">
      Last Deep backfill
      {end.finishedAt !== null &&
        ` ended ${Effect.runSync(datedTime(end.finishedAt))}`}
      <RunStatus outcome={end.outcome} />
    </p>
  )
}

export function MonthsWall({
  coverage,
  deep,
  deepEnd,
  inProgress,
}: {
  coverage: KseiCoverage
  deep: DeepBackfill
  deepEnd: DeepEnd
  // Whether a KSEI archive run is in progress.
  inProgress: boolean
}) {
  const id = useId()
  // By month, so a refresh keeps it.
  const [selected, setSelected] = useState(coverage.newestEnded)
  const month = Effect.runSync(monthsOf(coverage)).find(
    (each) => each.month === selected
  )
  return (
    <section
      aria-labelledby={id}
      className="bg-surface @container min-w-0 rounded-md border border-border"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-4 py-3">
        <h2 id={id} className="text-[15px] leading-[22px] font-semibold">
          Months since November 2018
        </h2>
        <p className="text-secondary-text text-[13px]">
          Securities statistics above, Securities holdings below.
        </p>
      </header>
      <div className="grid grid-cols-[minmax(0,1fr)] border-t border-border @4xl:grid-cols-[minmax(0,1fr)_21rem] min-[3200px]:@4xl:grid-cols-[minmax(0,1fr)_53.75rem]">
        <div className="min-w-0 px-2 pt-1 pb-3 @2xl:px-4">
          <Wall
            coverage={coverage}
            selected={selected}
            onSelect={setSelected}
          />
        </div>
        <div className="min-w-0 border-t border-border @4xl:border-t-0 @4xl:border-l">
          {month && <MonthPanel month={month} deep={deep} />}
        </div>
      </div>
      <div className="border-t border-border px-4 py-3">
        <MarkLegend styles={LEGEND} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border px-4 py-3">
        <div className="num text-secondary-text flex min-w-0 flex-col gap-1 text-[13px] leading-5">
          <Counts coverage={coverage} />
          <LastDeepBackfill end={deepEnd} />
        </div>
        <div className="ml-auto flex flex-col items-end gap-1">
          <RunArchiveButton
            inProgress={inProgress}
            start={deepBackfillKseiFn}
            icon={IconHistory}
            variant="ghost"
            className={QUIET}
            note={false}
            confirm={{
              title: "Start a deep backfill?",
              description:
                "Probes ksei.co.id for each month since November 2018 that the archive lacks and KSEI no longer lists.",
              confirmLabel: "Deep backfill",
            }}
          >
            Deep backfill
          </RunArchiveButton>
          {inProgress && <InProgressNote />}
        </div>
      </div>
    </section>
  )
}

/** The archive's reports and size. */
export function KseiArchiveHolds({
  totals: { reports, bytes },
}: {
  totals: { readonly reports: number; readonly bytes: number }
}) {
  return (
    <p className="num text-[13px] text-muted-foreground">
      {reports === 0
        ? "No KSEI report is archived yet."
        : `The archive holds ${Effect.runSync(count(reports, "report", "reports"))}, ${Effect.runSync(byteSize(bytes))}.`}
    </p>
  )
}
