import { createFileRoute } from "@tanstack/react-router"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useRef } from "react"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import { useKindGrids } from "@/components/admin/archive/kind-grids"
import { Panes, PANES_PAGE, usePanes } from "@/components/admin/archive/panes"
import { ParseCoveragePane } from "@/components/admin/archive/parse-coverage-pane"
import {
  ReportKindsTable,
  type ReportKindRowProps,
} from "@/components/admin/archive/report-kinds-table"
import { useLivePage } from "@/components/admin/archive/use-live-page"
import { ArchiveHolds } from "@/components/admin/shareholding/archive-lines"
import { ArchiveStatusLine } from "@/components/admin/shareholding/archive-status"
import { COUNT_STOCKS } from "@/components/admin/shareholding/count-stocks"
import { JOB_START } from "@/components/admin/shareholding/job-starts"
import { NeedsAttention } from "@/components/admin/shareholding/needs-attention"
import { OtherJobs } from "@/components/admin/shareholding/other-jobs"
import { ShareholdingDayLog } from "@/components/admin/shareholding/run-log"
import { useSectorRun } from "@/components/admin/shareholding/sector-run"
import { DayLogFilter } from "@/lib/day-log"
import {
  logFilterOf,
  logFilterSearch,
  parseLogFilterSearch,
} from "@/lib/log-filter-search"
import { shareholdingArchiveFn } from "@/server/admin/shareholding.functions"
import {
  KIND_LABEL,
  PARSED_KINDS,
  type ParsedKind,
} from "@/server/shareholding/kind"

const loadPage = loadServerFn(() => shareholdingArchiveFn())

export const Route = createFileRoute("/_app/admin/shareholding")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "Shareholding archive" }]),
  },
  // No loaderDeps: the filter narrows the runs already read.
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseLogFilterSearch(DayLogFilter, raw)),
  loader: () => runLoader(loadPage),
  head: () => ({ meta: [{ title: "Shareholding archive · KUMORA Terminal" }] }),
  component: ShareholdingPage,
})

function ShareholdingPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const heading = useRef<HTMLHeadingElement>(null)
  const archive = useLivePage(Route.useLoaderData(), {
    inProgress: ({ status: { waiting } }) => waiting.inProgress.length > 0,
    unrecorded: ({ loggedRuns }) =>
      loggedRuns.some(({ outcome }) => outcome === "running"),
    load: loadPage,
    landing: heading,
  })
  const panes = usePanes(heading)
  const three = panes.three === true
  const grids = useKindGrids<ParsedKind>()
  const { status, totals, now } = archive
  const sectorRun = useSectorRun(status.attention)
  // What each kind's row adds to its name and held dates.
  const parsed = {
    "above-5": {
      grid: { layout: "day", parseCoverage: archive.above5ParseCoverage },
      lastParseRun: archive.lastAbove5ParseRun,
    },
    "above-1": {
      grid: {
        layout: "month",
        parseCoverage: archive.above1ParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastAbove1ParseRun,
    },
    "investor-type": {
      grid: {
        layout: "month",
        parseCoverage: archive.investorTypeParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastInvestorTypeParseRun,
    },
    "investor-classification": {
      grid: {
        layout: "month",
        parseCoverage: archive.classificationParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastClassificationParseRun,
    },
  } as const satisfies Record<ParsedKind, unknown>
  const kinds = PARSED_KINDS.map((kind): ReportKindRowProps<ParsedKind> => ({
    kind,
    ...parsed[kind],
    parseNow: JOB_START[kind],
    grid: {
      ...parsed[kind].grid,
      title: KIND_LABEL[kind],
      countStocks: COUNT_STOCKS[kind],
    },
    held: totals.kinds[kind],
    nextDeadline: archive.nextDeadlines[kind],
  }))
  return (
    <div className={cn(PANES_PAGE, "flex flex-col gap-6 py-6")}>
      <header className="flex flex-col gap-1">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-[28px] leading-9 font-semibold tracking-[-0.01em]"
        >
          Shareholding archive
        </h1>
        <ArchiveStatusLine status={status} />
      </header>
      <Panes
        panes={panes}
        summary={
          <>
            <NeedsAttention
              attention={status.attention}
              runs={archive.loggedRuns}
              sectorRun={sectorRun}
            />
            <ReportKindsTable
              kinds={kinds}
              now={now}
              grids={grids}
              three={three}
            />
            <OtherJobs
              archiveRun={{ lastRun: archive.lastRun, now }}
              profileSnapshots={{
                lastRun: archive.lastProfileSnapshotRun,
                nextRun: archive.nextProfileSnapshotRun,
                now,
              }}
              sectors={{ ...archive.sectors, sectorRun }}
            />
          </>
        }
        parseCoverage={
          <ParseCoveragePane kinds={kinds} grids={grids} three={three} />
        }
        log={
          <ShareholdingDayLog
            runs={archive.loggedRuns}
            scheduled={archive.scheduledRuns}
            now={now}
            filter={Effect.runSync(logFilterOf(search))}
            onFilter={(filter) =>
              void navigate({
                search: Effect.runSync(logFilterSearch(filter)),
                replace: true,
                resetScroll: false,
              })
            }
          />
        }
        footer={<ArchiveHolds totals={totals} />}
      />
    </div>
  )
}
