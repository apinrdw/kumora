// Every disclosure day of the Disclosures page: a row per year, newest
// first, with a cell per month that opens its days, and a day its detail
// (spec apinrdw/kumora#854, "Days").
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle"
import type { WibDate } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { type CSSProperties, useId, useState } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { kFocus } from "@/components/k/styles"
import {
  type CoverageDay,
  disclosureDayName,
  type DisclosureMonth,
  type DisclosureYear,
  disclosureYears,
  MONTH_ABBRS,
} from "@/lib/disclosure-days"
import { count } from "@/lib/format"
import type { DisclosureCoverage } from "@/server/disclosures/coverage"

import { DisclosureDayDetailPanel, type ReadDisclosureDay } from "./day-detail"
import { DAY_STATE, DayLegend, DayMark } from "./day-marks"

export type { ReadDisclosureDay } from "./day-detail"

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"]

// The columns a year's row shares with the month names over them: the year,
// then 12 months. Narrower, 4 months a line under the year.
const YEAR_COLUMNS =
  "grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-1.5 @min-[40rem]:grid-cols-[3.5rem_minmax(0,1fr)]"
const MONTH_COLUMNS = "grid grid-cols-4 gap-1 @min-[40rem]:grid-cols-12"

// The month names over the 12 columns; each cell's own label names it.
function MonthLabels() {
  return (
    <div aria-hidden className={cn(YEAR_COLUMNS, "hidden @min-[40rem]:grid")}>
      <span />
      <span
        className={cn(
          MONTH_COLUMNS,
          "text-center text-xs leading-4 text-muted-foreground"
        )}
      >
        {MONTH_ABBRS.map((abbr) => (
          <span key={abbr}>{abbr}</span>
        ))}
      </span>
    </div>
  )
}

// A month as a button, marked by its worst day, with its days complete.
function MonthButton({ month }: { month: DisclosureMonth }) {
  // Its column at 4 and 12 months a line, its own in every year.
  const columns = {
    "--at-4": ((month.number - 1) % 4) + 1,
    "--at-12": month.number,
  } as CSSProperties
  return (
    <Toggle
      value={month.month}
      aria-label={`${month.name}: ${month.counts}`}
      style={columns}
      className={cn(
        "col-start-(--at-4) flex h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xs border px-0.5 py-0 text-xs leading-4 font-normal text-foreground @min-[40rem]:col-start-(--at-12) @min-[56rem]:flex-row @min-[56rem]:gap-1.5",
        DAY_STATE[month.worst].cell,
        "hover:bg-elevated data-pressed:bg-selected data-pressed:border-primary",
        kFocus
      )}
    >
      <span className="flex items-center gap-1.5">
        <DayMark state={month.worst} className="size-3 shrink-0" />
        <span className="text-secondary-text @min-[40rem]:hidden">
          {month.abbr}
        </span>
      </span>{" "}
      <span className="num">{month.figures}</span>
    </Toggle>
  )
}

// A day named like `4 July 2023: Stuck (3 attachments wait, 1 stuck)`.
const dayLabel = Effect.fnUntraced(function* ({
  date,
  state,
  waiting,
  stuckAttachments,
}: CoverageDay) {
  const waits =
    waiting === 0
      ? ""
      : ` (${yield* count(waiting, "attachment waits", "attachments wait")}${stuckAttachments === 0 ? "" : `, ${stuckAttachments} stuck`})`
  return `${yield* disclosureDayName(date)}: ${DAY_STATE[state].label}${waits}`
})

// The open month's days, as buttons from Monday, and the open day's detail.
function MonthDays({
  month,
  readAt,
  readDay,
}: {
  month: DisclosureMonth
  readAt: string
  readDay: ReadDisclosureDay
}) {
  const id = useId()
  const [open, setOpen] = useState<WibDate>()
  return (
    <section
      aria-labelledby={id}
      className="bg-canvas/55 flex flex-col gap-3 rounded-sm border border-border p-3 @min-[40rem]:mb-3"
    >
      <h4 id={id} className="text-[15px] leading-[22px] font-semibold">
        {month.name}
      </h4>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-5 @min-[44rem]:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex max-w-80 flex-col gap-1">
          <div
            aria-hidden
            className="grid grid-cols-7 gap-1 text-center text-[11px] leading-4 text-muted-foreground"
          >
            {WEEKDAYS.map((weekday, index) => (
              <span key={index}>{weekday}</span>
            ))}
          </div>
          <ToggleGroup
            aria-labelledby={id}
            value={open === undefined ? [] : [open]}
            onValueChange={([next]) =>
              setOpen(month.days.find((day) => day?.date === next)?.date)
            }
            className="grid w-full grid-cols-7 gap-1 border-0 bg-transparent p-0"
          >
            {month.days.map((day, index) => {
              if (day === null) return null
              const label = Effect.runSync(dayLabel(day))
              return (
                <Toggle
                  key={day.date}
                  value={day.date}
                  aria-label={label}
                  title={label}
                  style={{ gridColumnStart: ((month.offset + index) % 7) + 1 }}
                  className={cn(
                    "bg-surface num flex h-10 min-w-0 flex-col items-center justify-center gap-1 rounded-xs border border-border p-0 text-xs leading-4 font-normal text-foreground",
                    "hover:bg-elevated data-pressed:bg-selected data-pressed:border-primary",
                    kFocus
                  )}
                >
                  {index + 1}
                  <DayMark state={day.state} className="size-2.5" />
                </Toggle>
              )
            })}
          </ToggleGroup>
        </div>
        {open === undefined ? (
          <p className="text-secondary-text text-[13px] leading-5">
            Choose a day to see what it holds.
          </p>
        ) : (
          <DisclosureDayDetailPanel
            key={open}
            day={open}
            readAt={readAt}
            readDay={readDay}
          />
        )}
      </div>
    </section>
  )
}

function YearMonths({
  year: { year, complete, total, months },
  open,
  onOpen,
  readAt,
  readDay,
}: {
  year: DisclosureYear
  // The open month, of any year.
  open: string | undefined
  onOpen: (month: string | undefined) => void
  readAt: string
  readDay: ReadDisclosureDay
}) {
  const id = useId()
  const opened = months.find(({ month }) => month === open)
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className={cn(YEAR_COLUMNS, "items-center")}>
        <div className="flex items-baseline gap-2 @min-[40rem]:flex-col @min-[40rem]:gap-0">
          <h3 id={id} className="num text-sm leading-4 font-semibold">
            {year}
          </h3>
          <p className="num text-xs leading-[18px] text-muted-foreground">
            <span aria-hidden>
              {complete}/{total}
            </span>
            <span className="sr-only">
              {complete} of {Effect.runSync(count(total, "day", "days"))}{" "}
              complete
            </span>
          </p>
        </div>
        <ToggleGroup
          aria-label={`Months of ${year}`}
          value={opened === undefined ? [] : [opened.month]}
          onValueChange={([next]) => onOpen(next)}
          className={cn(MONTH_COLUMNS, "w-full border-0 bg-transparent p-0")}
        >
          {months.map((month) => (
            <MonthButton key={month.month} month={month} />
          ))}
        </ToggleGroup>
      </div>
      {opened !== undefined && (
        <MonthDays
          key={opened.month}
          month={opened}
          readAt={readAt}
          readDay={readDay}
        />
      )}
    </section>
  )
}

/**
 * Each disclosure day from IDX's first to today
 * (server/disclosures/coverage.ts), by year and month, with how many days
 * are in each state and the earliest day the archive holds. `readAt` is when
 * the page read it, and `readDay` reads a day a reader opens. The open month
 * and day stay open when the page is read again.
 */
export function DisclosureAllDaysCard({
  coverage,
  readAt,
  readDay,
}: {
  coverage: DisclosureCoverage
  readAt: string
  readDay: ReadDisclosureDay
}) {
  const [open, setOpen] = useState<string>()
  const { earliestDay, complete, recent, incomplete, stuck, notListed } =
    coverage
  return (
    <ArchiveCard title="All days" aside={<DayLegend />}>
      <p className="num text-secondary-text max-w-[65ch] text-[13px] leading-5 text-pretty">
        {earliestDay === null ? (
          "The archive holds no disclosure yet."
        ) : (
          <>
            Holds disclosures from{" "}
            <span className="font-data text-xs whitespace-nowrap">
              {earliestDay}
            </span>
            .
          </>
        )}{" "}
        {Effect.runSync(count(complete, "day complete", "days complete"))},{" "}
        {recent > 0 && `${recent} recent, `}
        {stuck > 0 && `${stuck} stuck, `}
        {incomplete} incomplete, {notListed} not yet listed.
      </p>
      <div className="@container">
        <div className="flex flex-col gap-4 @min-[40rem]:gap-2">
          <MonthLabels />
          {Effect.runSync(disclosureYears(coverage)).map((year) => (
            <YearMonths
              key={year.year}
              year={year}
              open={open}
              onOpen={setOpen}
              readAt={readAt}
              readDay={readDay}
            />
          ))}
        </div>
      </div>
    </ArchiveCard>
  )
}
