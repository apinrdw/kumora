// The Disclosures page's recent days as a ledger: a row per day with what
// the archive holds of it and its runs, that opens to the day's detail (spec
// apinrdw/kumora#854, "Days").
import { IconChevronDown } from "@tabler/icons-react"
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@ui-sdk/react/accordion"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { kFocus } from "@/components/k/styles"
import {
  DAY_SLOTS,
  type RecentDay,
  recentDayRows,
  type RunSlot,
} from "@/lib/disclosure-recent-days"
import { count, plain } from "@/lib/format"
import type { DisclosureCoverage } from "@/server/disclosures/coverage"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"
import type { RecentDayCounts } from "@/server/disclosures/recent-days"
import type { DisclosureRunSummary } from "@/server/disclosures/run-result"
import { DISCLOSURE_INTERVAL } from "@/server/disclosures/schedule"

import { DisclosureDayDetailPanel, type ReadDisclosureDay } from "./day-detail"
import { DAY_STATE, DayMark } from "./day-marks"

// The columns a row shares with the labels over them: the day, three
// figures, the runs and the chevron. Narrower, the runs take a line of their
// own, and on a phone the figures do too.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_1rem] gap-x-4 @min-[30rem]:grid-cols-[minmax(0,1fr)_5.5rem_5.5rem_4rem_1rem] @min-[48rem]:grid-cols-[8rem_5.5rem_5.5rem_4rem_minmax(0,1fr)_1rem]"

const HEIGHT = 24
// A run that stored nothing still shows.
const LOWEST = 2

// A bar per slot a run started in, on one scale for every day: `most` is the
// tallest. What failed runs stored is red, and their slot has a ground of the
// full height, so it differs in shape as well as color. The row's label says the same in words.
function RunBars({
  slots,
  most,
}: {
  slots: ReadonlyArray<RunSlot>
  most: number
}) {
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${DAY_SLOTS} ${HEIGHT}`}
      preserveAspectRatio="none"
      // A forced palette would draw a failed slot like the others.
      className="border-grid h-6 w-full border-b forced-color-adjust-none"
    >
      {[1, 2, 3].map((quarter) => (
        <rect
          key={quarter}
          x={(quarter * DAY_SLOTS) / 4}
          width={0.25}
          height={HEIGHT}
          className="fill-grid"
        />
      ))}
      {slots.map(({ slot, stored, failedStored }) => {
        const bar = (attachments: number) => {
          const height =
            most === 0
              ? LOWEST
              : Math.max(LOWEST, (attachments / most) * HEIGHT)
          return { x: slot, y: HEIGHT - height, width: 0.75, height }
        }
        return (
          <g key={slot}>
            {failedStored !== null && (
              <rect
                x={slot}
                width={0.75}
                height={HEIGHT}
                className="fill-down/40"
              />
            )}
            <rect
              data-slot-of-day={slot}
              data-outcome={failedStored === null ? "ended" : "failed"}
              {...bar(stored)}
              className="fill-volume"
            />
            {failedStored !== null && (
              <rect
                data-failed-part
                {...bar(failedStored)}
                className="fill-down"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}

// A figure of a row, with its unit beside it while the labels over the
// columns don't show.
function Figure({
  unit,
  className,
  children,
}: {
  unit: string
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn("num whitespace-nowrap @min-[30rem]:text-right", className)}
    >
      {children}
      <span className="text-muted-foreground @min-[30rem]:hidden"> {unit}</span>
    </span>
  )
}

// A day nothing is known of yet shows dashes, not zeros.
const UNKNOWN = ["disclosures", "attachments", "waiting"]

function Figures({ counts }: { counts: RecentDay["counts"] }) {
  return (
    <span className="col-span-full row-start-2 flex flex-wrap gap-x-4 @min-[30rem]:contents">
      {counts === null ? (
        UNKNOWN.map((unit) => (
          <Figure key={unit} unit={unit} className="text-muted-foreground">
            —
          </Figure>
        ))
      ) : (
        <>
          <Figure
            unit={counts.disclosures === 1 ? "disclosure" : "disclosures"}
          >
            {Effect.runSync(plain(counts.disclosures))}
          </Figure>
          <Figure unit={counts.stored === 1 ? "attachment" : "attachments"}>
            {Effect.runSync(plain(counts.stored))}
          </Figure>
          {counts.waiting === 0 ? (
            <Figure unit="waiting" className="text-muted-foreground">
              None
            </Figure>
          ) : counts.stuck > 0 ? (
            <span className="num text-down whitespace-nowrap @min-[30rem]:text-right">
              {Effect.runSync(plain(counts.stuck))} stuck
            </span>
          ) : (
            <Figure unit="waiting" className="text-warning">
              {Effect.runSync(plain(counts.waiting))}
            </Figure>
          )}
        </>
      )}
    </span>
  )
}

function DayRow({ day, most }: { day: RecentDay; most: number }) {
  return (
    <AccordionTrigger
      aria-label={day.label}
      className={cn(
        COLUMNS,
        "group h-auto w-full items-center gap-y-1.5 rounded-none px-5 py-2.5 text-left text-[13px] leading-5 font-normal text-foreground",
        "hover:bg-elevated/60 aria-expanded:bg-elevated",
        kFocus,
        "focus-visible:-outline-offset-2"
      )}
    >
      <span className="flex items-center gap-2 font-semibold">
        <DayMark state={day.state} className="size-3 shrink-0" />
        {day.name}
      </span>
      <Figures counts={day.counts} />
      <span className="col-span-full flex min-w-0 flex-col gap-0.5 @min-[48rem]:col-span-1 @min-[48rem]:col-start-5">
        <RunBars slots={day.slots} most={most} />
        <span className="num text-secondary-text text-xs leading-[18px]">
          {day.runs}
        </span>
      </span>
      <IconChevronDown
        aria-hidden
        className="col-start-2 row-start-1 size-4 text-muted-foreground group-aria-expanded:rotate-180 motion-safe:transition-transform @min-[30rem]:col-start-5 @min-[48rem]:col-start-6"
      />
    </AccordionTrigger>
  )
}

// The labels over the columns; each row's own label names its figures.
function Labels() {
  return (
    <div
      aria-hidden
      className={cn(
        COLUMNS,
        "hidden px-5 py-2 text-xs leading-[18px] text-muted-foreground @min-[30rem]:grid [&>:nth-child(n+2):nth-child(-n+4)]:text-right"
      )}
    >
      <span>Day</span>
      <span>Disclosures</span>
      <span>Attachments</span>
      <span>Waiting</span>
      <span className="hidden @min-[48rem]:block">
        Runs, 00:00 to 24:00 WIB
      </span>
    </div>
  )
}

// How to read the bars, and what starts a run on this stage.
function BarsNote({
  most,
  none,
  runsSchedule,
}: {
  most: number
  none: boolean
  runsSchedule: boolean
}) {
  return (
    <p className="text-secondary-text max-w-[75ch] text-xs leading-[18px] text-pretty">
      {none
        ? `No run started in these ${RECENT_DAYS} days.`
        : `A bar is ${DISCLOSURE_INTERVAL} of the WIB day in which a run started, taller where it stored more attachments. Red on a full-height ground is a failed run.`}{" "}
      {most > 0 &&
        `The tallest stored ${Effect.runSync(plain(most))} ${most === 1 ? "attachment" : "attachments"}. `}
      {runsSchedule
        ? `A run starts every ${DISCLOSURE_INTERVAL}.`
        : "This stage runs no schedule: a run starts only when an admin starts it."}
    </p>
  )
}

/**
 * The last RECENT_DAYS days of `coverage`, newest first, with what the
 * archive holds of each (`days`) and the runs started on them. A row opens
 * the day's detail, read with `readDay` and again when `readAt` changes; open
 * rows stay open when the page is read again.
 */
export function DisclosureRecentDaysCard({
  coverage,
  days,
  runs,
  runsSchedule,
  readAt,
  readDay,
}: {
  coverage: DisclosureCoverage
  days: ReadonlyArray<RecentDayCounts>
  runs: ReadonlyArray<DisclosureRunSummary>
  // Whether this stage starts runs by a schedule.
  runsSchedule: boolean
  readAt: string
  readDay: ReadDisclosureDay
}) {
  const recent = Effect.runSync(
    recentDayRows(coverage, days, runs, (state) => DAY_STATE[state].label)
  )
  const most = Math.max(
    0,
    ...recent.flatMap(({ slots }) => slots.map(({ stored }) => stored))
  )
  return (
    <ArchiveCard
      title={`Last ${Effect.runSync(count(RECENT_DAYS, "day", "days"))}`}
      aside={
        <span className="text-secondary-text text-[13px]">
          Every run lists these again
        </span>
      }
    >
      <div className="@container -mx-5 -mt-5 border-b border-border">
        <Labels />
        <Accordion
          multiple
          className="flex w-full max-w-none flex-col divide-y divide-border border-0"
        >
          {recent.map((day) => (
            <AccordionItem key={day.date} value={day.date}>
              <AccordionHeader className="m-0">
                <DayRow day={day} most={most} />
              </AccordionHeader>
              <AccordionPanel className="bg-canvas/55 border-t border-border p-5">
                <DisclosureDayDetailPanel
                  day={day.date}
                  heading="h4"
                  readAt={readAt}
                  readDay={readDay}
                />
              </AccordionPanel>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
      <BarsNote
        most={most}
        none={runs.length === 0}
        runsSchedule={runsSchedule}
      />
    </ArchiveCard>
  )
}
