import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { useRef } from "react"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import {
  ReportKindsTable,
  type ReportKindRowProps,
} from "@/components/admin/archive/report-kinds-table"
import { useLivePage } from "@/components/admin/archive/use-live-page"
import {
  ArchiveHolds,
  NextRuns,
} from "@/components/admin/shareholding/archive-lines"
import { ArchiveStatusLine } from "@/components/admin/shareholding/archive-status"
import { JOB_START } from "@/components/admin/shareholding/job-starts"
import { NeedsAttention } from "@/components/admin/shareholding/needs-attention"
import { OtherJobs } from "@/components/admin/shareholding/other-jobs"
import { ShareholdingDayLog } from "@/components/admin/shareholding/run-log"
import { useSectorRun } from "@/components/admin/shareholding/sector-run"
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
  loader: () => runLoader(loadPage),
  head: () => ({ meta: [{ title: "Shareholding archive · KUMORA Terminal" }] }),
  component: ShareholdingPage,
})

function ShareholdingPage() {
  const heading = useRef<HTMLHeadingElement>(null)
  const archive = useLivePage(Route.useLoaderData(), {
    inProgress: ({ status: { waiting } }) => waiting.inProgress.length > 0,
    load: loadPage,
    landing: heading,
  })
  const { status, totals, now } = archive
  const sectorRun = useSectorRun(
    status.attention.some(({ _tag }) => _tag === "Sectors")
  )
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
  const kinds = PARSED_KINDS.map((kind): ReportKindRowProps => ({
    ...parsed[kind],
    parseNow: JOB_START[kind],
    grid: { ...parsed[kind].grid, title: KIND_LABEL[kind] },
    held: totals.kinds[kind],
  }))
  return (
    <div className="flex flex-col gap-6 py-6">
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
      <NeedsAttention attention={status.attention} sectorRun={sectorRun} />
      <ReportKindsTable kinds={kinds} now={now} />
      <OtherJobs
        archiveRun={{ lastRun: archive.lastRun, now }}
        sectors={{ ...archive.sectors, sectorRun }}
      />
      <NextRuns
        nextRun={archive.nextRun}
        nextParseRun={archive.nextParseRun}
        nextSectorRun={archive.nextSectorRun}
      />
      <ShareholdingDayLog runs={archive.recentRuns} now={now} />
      <ArchiveHolds totals={totals} />
    </div>
  )
}
