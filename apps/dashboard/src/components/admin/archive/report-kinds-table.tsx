// An archive's report kinds, a row each: what it holds, how far it is
// parsed, its last parse run and Parse now. A row opens its parse coverage
// grid; opening one leaves the others as they are.
import { IconChevronRight, IconFileAnalytics } from "@tabler/icons-react"
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useId } from "react"

import { kFocus } from "@/components/k/styles"
import { count } from "@/lib/format"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"

import {
  archiveFullCell,
  archiveFullRow,
  archiveRowGroup,
  ArchiveTable,
  ArchiveTableCell,
  ArchiveTableNotes,
  ArchiveTableRow,
  type ArchiveColumn,
  LastRunOutcome,
  Nothing,
} from "./archive-table"
import { CoverageStrip } from "./coverage-strip"
import { RunFailed } from "./last-run-card"
import {
  ParseCoverageGrid,
  type ParseCoverageGridProps,
  ParseCoverageLegend,
} from "./parse-coverage-card"
import { ParseFailures } from "./parse-run-card"
import { RowRunAction } from "./row-action"

const COLUMNS = [
  { label: "Kind" },
  { label: "Newest report", className: "w-[7.25rem]" },
  { label: "Held", className: "w-[5.75rem]" },
  { label: "Parse coverage", className: "w-[14.5rem]" },
  { label: "Last parse run", className: "w-[9rem]" },
] as const satisfies ReadonlyArray<ArchiveColumn>

// Every column, the action's included.
const COLUMN_COUNT = COLUMNS.length + 1

export interface ReportKindRowProps {
  // Its name and its parse coverage.
  readonly grid: ParseCoverageGridProps
  readonly held: {
    // Report dates held, each once.
    readonly dates: number
    // The newest of them, YYYY-MM-DD, null when none is held.
    readonly newest: string | null
  }
  readonly lastParseRun: RunView<ParseRunResult> | undefined
  // The kind's Parse now server function.
  readonly parseNow: () => Promise<{ readonly id: string }>
}

// What the last parse run couldn't do, under its kind's row.
function Notes({
  result,
  unit,
}: {
  result: ParseRunResult
  unit: ParseCoverageGridProps["layout"]
}) {
  if (result.outcome !== "failed" && result.parseFailures.length === 0)
    return null
  return (
    <ArchiveTableNotes columns={COLUMN_COUNT}>
      {result.outcome === "failed" && <RunFailed error={result.error} />}
      <ParseFailures result={result} unit={unit} />
    </ArchiveTableNotes>
  )
}

function KindRow({
  grid,
  held,
  lastParseRun,
  parseNow,
  now,
}: ReportKindRowProps & { now: string }) {
  const id = useId()
  return (
    <Collapsible
      render={<tbody aria-labelledby={id} className={archiveRowGroup} />}
    >
      <ArchiveTableRow
        name={
          <h3 id={id}>
            <CollapsibleTrigger
              className={cn(
                "group inline-flex min-h-6 items-start gap-2 rounded-xs text-left text-sm leading-[22px] font-semibold",
                kFocus
              )}
            >
              <IconChevronRight
                aria-hidden
                stroke={1.75}
                className="mt-[3px] size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-aria-expanded:rotate-90 motion-reduce:transition-none"
              />
              {grid.title}
            </CollapsibleTrigger>
          </h3>
        }
        action={
          <RowRunAction
            label="Parse now"
            job={grid.title}
            icon={IconFileAnalytics}
            inProgress={lastParseRun?.inProgress ?? false}
            start={parseNow}
          />
        }
      >
        <ArchiveTableCell label="Newest report">
          {held.newest === null ? (
            <Nothing />
          ) : (
            <span className="num">{held.newest}</span>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Held">
          {held.dates === 0 ? (
            <Nothing />
          ) : (
            <span className="num">
              {Effect.runSync(
                count(held.dates, grid.layout, `${grid.layout}s`)
              )}
            </span>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Parse coverage">
          <CoverageStrip grid={grid} />
        </ArchiveTableCell>
        <ArchiveTableCell label="Last parse run">
          <LastRunOutcome lastRun={lastParseRun} now={now} />
        </ArchiveTableCell>
      </ArchiveTableRow>
      {lastParseRun !== undefined && (
        <Notes result={lastParseRun.result} unit={grid.layout} />
      )}
      <CollapsiblePanel render={<tr className={archiveFullRow} />}>
        <td colSpan={COLUMN_COUNT} className={archiveFullCell}>
          <div className="flex flex-col gap-4 border-t border-border pt-4">
            <ParseCoverageLegend missing />
            <ParseCoverageGrid grid={grid} heading="Parse coverage" />
          </div>
        </td>
      </CollapsiblePanel>
    </Collapsible>
  )
}

export function ReportKindsTable({
  kinds,
  now,
}: {
  kinds: ReadonlyArray<ReportKindRowProps>
  // When the page read the runs, for a running run's time so far.
  now: string
}) {
  return (
    <ArchiveTable
      title="Report kinds"
      description="Open a kind for its parse coverage."
      columns={COLUMNS}
    >
      {kinds.map((kind) => (
        <KindRow key={kind.grid.title} {...kind} now={now} />
      ))}
    </ArchiveTable>
  )
}
