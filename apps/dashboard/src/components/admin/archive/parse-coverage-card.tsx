import { IconCheck, IconMinus, IconRefresh, IconX } from "@tabler/icons-react"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { Nothing } from "@/components/admin/archive/archive-table"
import { Detail, DetailList } from "@/components/admin/archive/detail-list"
import {
  DayGrid,
  MarkLegend,
  type MarkStyle,
  MonthGrid,
} from "@/components/admin/archive/month-grid"
import type { GridViewState } from "@/components/admin/archive/month-fold"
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
// cross, an empty dashed square, a dash with no square. A late report's is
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
const shortSha = Effect.fnUntraced(function* (sha256: string) {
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

function HeldDetails({
  state,
  newestSha256,
  parsed,
  staleCauses,
  failure,
}: ParseCoverageMonth) {
  const causes = staleCauses.map((cause) => STALE_CAUSE[cause]).join(", ")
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
            <span className="font-data">{parsed.stockCount}</span>
          </Detail>
        </>
      )}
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

// The selected month's or day's detail, under its grid.
function CellDetail({
  title,
  unit,
  name,
  cell,
}: {
  title: string
  unit: "month" | "day"
  name: string
  cell: ParseCoverageCell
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
          <HeldDetails {...cell} />
        )}
      </DetailList>
    </section>
  )
}

// A kind's parse coverage: a monthly kind's year by month, or a daily
// kind's (the Above-5% parse run's) month by day. Day grids list the newest
// month first; month grids the newest year only where `newestFirst`.
export type ParseCoverageGridProps = { readonly title: string } & (
  | {
      readonly layout: "month"
      readonly parseCoverage: ParseCoverage
      readonly newestFirst?: boolean
    }
  | { readonly layout: "day"; readonly parseCoverage: DailyParseCoverage }
)

const { missing: MISSING, ...HELD_STATES } = PARSE_COVERAGE_STATE

// Missing is named only where the grids can have it: the KSEI archive's
// can't.
export function ParseCoverageLegend({ missing }: { missing: boolean }) {
  const held = Object.values(HELD_STATES)
  return (
    <MarkLegend
      styles={
        missing
          ? [...held, { ...MISSING, label: "Missing, red when late" }]
          : held
      }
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

/**
 * Each grid's kind, a Report kind or a KSEI report kind: every archived
 * month's, or for a daily kind every archived trading day's, parse coverage
 * (server/holdings/parse-coverage.ts), titled by the kind. Read-only: Parse
 * now on the parse run card parses every month not parsed. A daily kind's
 * grid spans the card's width, for its 31 columns.
 */
export function ParseCoverageCard({
  grids,
}: {
  grids: ReadonlyArray<ParseCoverageGridProps>
}) {
  return (
    <ArchiveCard title="Parse coverage" aside={null}>
      <ParseCoverageLegend missing={false} />
      <div className="@container">
        <div className="grid gap-6 @2xl:grid-cols-2">
          {grids.map((grid) => (
            <div
              key={grid.title}
              className={cn(
                "min-w-0",
                grid.layout === "day" && "@2xl:col-span-2"
              )}
            >
              <ParseCoverageGrid grid={grid} />
            </div>
          ))}
        </div>
      </div>
    </ArchiveCard>
  )
}
