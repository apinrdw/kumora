import {
  IconCheck,
  IconFileOff,
  IconMinus,
  IconRefresh,
  IconX,
} from "@tabler/icons-react"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { Nothing } from "@/components/admin/archive/archive-table"
import { Detail, DetailList } from "@/components/admin/archive/detail-list"
import {
  DayGrid,
  MarkLegend,
  type MarkStyle,
  MonthGrid,
} from "@/components/admin/archive/month-grid"
import type { GridViewState } from "@/components/admin/archive/month-fold"
import {
  type CountStocks,
  StocksParsed,
} from "@/components/admin/archive/stocks-parsed"
import { dateTime } from "@/lib/format"
import type {
  DailyParseCoverage,
  AbsentReport,
  ParseCoverage,
  ParseCoverageCell,
  ParseCoverageMonth,
  StaleCause,
} from "@/server/holdings/parse-coverage"

// Each state differs in shape as well as color: a filled square with a
// check, a filled square with a refresh arrow, an outlined square with a
// cross, an outlined square with a crossed-out file, an empty dashed square,
// a dash with no square. A late report's is
// Missing's in red, which its name and tooltip say beside the color.
const PARSE_COVERAGE_STATE = {
  parsed: {
    label: "Parsed",
    className: "border-up/70 bg-up/25 text-up",
    Icon: IconCheck,
  },
  stale: {
    label: "Stale",
    className: "border-warning/70 bg-warning/20 text-warning",
    Icon: IconRefresh,
  },
  failed: {
    label: "Failed",
    className: "border-down/80 text-down",
    Icon: IconX,
  },
  empty: {
    label: "Empty",
    className: "border-strong text-muted-foreground",
    Icon: IconFileOff,
  },
  "not-parsed": {
    label: "Not parsed yet",
    className: "border-dashed border-strong",
    Icon: null,
  },
  missing: {
    label: "Missing",
    className: "border-transparent text-muted-foreground",
    Icon: IconMinus,
  },
} as const satisfies Record<ParseCoverageCell["state"], MarkStyle>

// The Missing mark in red.
const LATE = {
  ...PARSE_COVERAGE_STATE.missing,
  label: "Missing, late",
  className: "border-transparent text-down",
} satisfies MarkStyle

/** A cell's mark and name: a late report's is Missing's own, in red. */
export const parseCoverageMark = Effect.fnUntraced(function* (
  cell: ParseCoverageCell
): Effect.fn.Return<MarkStyle> {
  return cell.state === "missing" && cell.late
    ? LATE
    : PARSE_COVERAGE_STATE[cell.state]
})

const STALE_CAUSE = {
  "newer-version": "newer version archived",
  "parser-updated": "parser updated",
} as const satisfies Record<StaleCause, string>

// A version's SHA-256, cut to its first 12 hex digits.
export const shortSha = Effect.fnUntraced(function* (sha256: string) {
  return sha256.slice(0, 12)
})

function MissingDetails({ deadline }: AbsentReport) {
  return (
    <>
      <Detail label="Archived">No report</Detail>
      <Detail label="Deadline">
        {deadline === null ? (
          <Nothing />
        ) : (
          `${Effect.runSync(dateTime(deadline))} archive run`
        )}
      </Detail>
    </>
  )
}

/** Why a month or day isn't parsed from its newest version. */
export function ParseLagDetails({
  state,
  staleCauses,
  failure,
}: ParseCoverageMonth) {
  const causes = staleCauses.map((cause) => STALE_CAUSE[cause]).join(", ")
  return (
    <>
      {state === "stale" && (
        <Detail label="Stale because">
          {causes.charAt(0).toUpperCase() + causes.slice(1)}
        </Detail>
      )}
      {failure !== null && (
        <>
          <Detail label="Failure">{failure.message}</Detail>
          <Detail label="Run">
            <span className="font-data text-xs">{failure.run}</span>
          </Detail>
        </>
      )}
    </>
  )
}

function HeldDetails({
  month,
  countStocks,
}: {
  month: ParseCoverageMonth
  countStocks: CountStocks
}) {
  const { date, newestSha256, parsed } = month
  return (
    <>
      <Detail label="Newest version">
        <span className="font-data text-xs">
          {Effect.runSync(shortSha(newestSha256))}
        </span>
      </Detail>
      {parsed === null ? (
        <Detail label="Parsed holdings">No parsed holdings</Detail>
      ) : (
        <>
          <Detail label="Parsed from">
            <span className="font-data text-xs">
              {Effect.runSync(shortSha(parsed.sha256))}
            </span>
          </Detail>
          <Detail label="Parser version">{parsed.parserVersion}</Detail>
          <Detail label="Parsed at">
            {Effect.runSync(dateTime(parsed.parsedAt))}
          </Detail>
          <Detail label="Stocks">
            <StocksParsed
              date={date}
              parsedAt={parsed.parsedAt}
              count={countStocks}
            />
          </Detail>
        </>
      )}
      <ParseLagDetails {...month} />
    </>
  )
}

// The selected month's or day's detail, under its grid.
function CellDetail({
  title,
  unit,
  name,
  cell,
  countStocks,
}: {
  title: string
  unit: "month" | "day"
  name: string
  cell: ParseCoverageCell
  countStocks: CountStocks
}) {
  return (
    <section
      aria-label={`${title} ${unit} detail`}
      className="bg-canvas/40 flex flex-col gap-3 rounded-sm border border-border px-4 py-3 text-sm leading-5"
    >
      <h4 className="text-[15px] leading-6 font-semibold">
        {name}{" "}
        {cell.state !== "missing" && (
          <>
            <span className="font-data text-secondary-text text-[13px] font-normal">
              {cell.date}
            </span>{" "}
          </>
        )}
        <span className="font-normal">
          {Effect.runSync(parseCoverageMark(cell)).label}
        </span>
      </h4>
      <DetailList>
        {cell.state === "missing" ? (
          <MissingDetails {...cell} />
        ) : (
          <HeldDetails month={cell} countStocks={countStocks} />
        )}
      </DetailList>
    </section>
  )
}

// A kind's parse coverage: a monthly kind's year by month, or a daily
// kind's (the Above-5% parse run's) month by day. Day grids list the newest
// month first; month grids the newest year only where `newestFirst`.
export type ParseCoverageGridProps = {
  readonly title: string
  // Counts an opened cell's stocks.
  readonly countStocks: CountStocks
} & (
  | {
      readonly layout: "month"
      readonly parseCoverage: ParseCoverage
      readonly newestFirst?: boolean
    }
  | { readonly layout: "day"; readonly parseCoverage: DailyParseCoverage }
)

// Empty is a KSEI report kind's alone, whose parse coverage the KSEI months
// wall shows, so this legend leaves it out.
const { missing: MISSING, empty: _empty, ...HELD_STATES } = PARSE_COVERAGE_STATE

export function ParseCoverageLegend() {
  return (
    <MarkLegend
      styles={[
        ...Object.values(HELD_STATES),
        { ...MISSING, label: "Missing, red when late" },
      ]}
    />
  )
}

/**
 * One kind's grid, titled by the kind unless `heading` says otherwise.
 * Selecting a month or day shows its detail under the grid. A daily kind's
 * grid folds its older months, but never one with a day that isn't parsed.
 * A `view` outlives the grid, for one that moves about its page.
 */
export function ParseCoverageGrid({
  grid,
  heading,
  view,
}: {
  grid: ParseCoverageGridProps
  heading?: ReactNode
  view?: GridViewState
}) {
  const shared = {
    view,
    title: heading ?? grid.title,
    label: `${grid.title} parse coverage`,
    empty: `No ${grid.title} report is archived yet.`,
    mark: (cell: ParseCoverageCell) => Effect.runSync(parseCoverageMark(cell)),
    // The date its report bears.
    describe: ({ date, state }: ParseCoverageCell) =>
      state === "missing" ? "" : `(${date})`,
    detail: (cell: ParseCoverageCell, name: string) => (
      <CellDetail
        title={grid.title}
        unit={grid.layout}
        name={name}
        cell={cell}
        countStocks={grid.countStocks}
      />
    ),
  }
  return grid.layout === "month" ? (
    <MonthGrid
      years={grid.parseCoverage}
      newestFirst={grid.newestFirst}
      {...shared}
    />
  ) : (
    <DayGrid
      months={grid.parseCoverage}
      keeps={({ state }) => state !== "parsed"}
      {...shared}
    />
  )
}
