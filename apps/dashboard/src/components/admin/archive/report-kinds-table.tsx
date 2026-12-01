// An archive's report kinds, a row each: what it holds, how far it is
// parsed, its last parse run and Parse now. A row opens its parse coverage
// grid; opening one leaves the others as they are. In three panes the grids are
// open beside the table (parse-coverage-pane.tsx), and a row doesn't open.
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
import { count, dateTime } from "@/lib/format"
import type { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"

import {
  archiveFullCell,
  archiveFullRow,
  archiveRowGroup,
  ArchiveTable,
  ArchiveTableCell,
  ArchiveTableRow,
  type ArchiveColumn,
  LastRunOutcome,
  Nothing,
} from "./archive-table"
import { ParseCoverageStrip } from "./parse-coverage-strip"
import type { KindGrid, KindGrids } from "./kind-grids"
import {
  ParseCoverageGrid,
  type ParseCoverageGridProps,
  ParseCoverageLegend,
} from "./parse-coverage-card"
import { RowRunAction } from "./row-action"

const COLUMNS = [
  { label: "Kind" },
  { label: "Newest report", className: "w-[7.25rem] @5xl:w-[11.75rem]" },
  { label: "Held", className: "w-[5.75rem]", numeric: true },
  { label: "Parse coverage", className: "w-[14.5rem]" },
  { label: "Last parse run", className: "w-[9rem]" },
] as const satisfies ReadonlyArray<ArchiveColumn>

// Every column, the action's included.
const COLUMN_COUNT = COLUMNS.length + 1

export interface ReportKindRowProps<Kind extends string = string> {
  readonly kind: Kind
  // Its name and its parse coverage.
  readonly grid: ParseCoverageGridProps
  readonly held: {
    // Report dates held, each once.
    readonly dates: number
    // The newest of them, YYYY-MM-DD, null when none is held.
    readonly newest: string | null
  }
  // When its next report is due, an ISO instant; null to say nothing of it.
  readonly nextDeadline: string | null
  readonly lastParseRun: RunView<ParseRunResult> | undefined
  // The kind's Parse now server function.
  readonly parseNow: () => Promise<{ readonly id: RunId }>
}

function KindRow({
  grid,
  held,
  nextDeadline,
  lastParseRun,
  parseNow,
  now,
  opened: { open, onOpen, view },
  three,
}: Omit<ReportKindRowProps, "kind"> & {
  now: string
  opened: KindGrid
  three: boolean
}) {
  const id = useId()
  return (
    <Collapsible
      open={open && !three}
      onOpenChange={(next) => onOpen(next)}
      render={<tbody aria-labelledby={id} className={archiveRowGroup} />}
    >
      <ArchiveTableRow
        name={
          <h3 id={id} className="text-sm leading-[22px] font-semibold">
            {three ? (
              grid.title
            ) : (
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
            )}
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
          {nextDeadline !== null && (
            <p className="num text-xs leading-[18px] text-muted-foreground">
              Next due {Effect.runSync(dateTime(nextDeadline))}
            </p>
          )}
        </ArchiveTableCell>
        <ArchiveTableCell label="Held" numeric>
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
          <ParseCoverageStrip grid={grid} />
        </ArchiveTableCell>
        <ArchiveTableCell label="Last parse run">
          <LastRunOutcome lastRun={lastParseRun} now={now} />
        </ArchiveTableCell>
      </ArchiveTableRow>
      {!three && (
        <CollapsiblePanel render={<tr className={archiveFullRow} />}>
          <td colSpan={COLUMN_COUNT} className={archiveFullCell}>
            <div className="flex flex-col gap-4 border-t border-border pt-4">
              <ParseCoverageLegend missing />
              <ParseCoverageGrid
                grid={grid}
                heading="Parse coverage"
                view={view}
              />
            </div>
          </td>
        </CollapsiblePanel>
      )}
    </Collapsible>
  )
}

export function ReportKindsTable<Kind extends string>({
  kinds,
  now,
  grids,
  three,
}: {
  kinds: ReadonlyArray<ReportKindRowProps<Kind>>
  // When the page read the runs, for a running run's time so far.
  now: string
  grids: KindGrids<Kind>
  // Whether the page is in three panes.
  three: boolean
}) {
  return (
    <ArchiveTable
      title="Report kinds"
      description={three ? undefined : "Open a kind for its parse coverage."}
      columns={COLUMNS}
    >
      {kinds.map(({ kind, ...row }) => (
        <KindRow
          key={kind}
          {...row}
          now={now}
          opened={grids(kind)}
          three={three}
        />
      ))}
    </ArchiveTable>
  )
}
