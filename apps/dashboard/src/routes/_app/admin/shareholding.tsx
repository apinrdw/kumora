import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import {
  ReportKindsTable,
  type ReportKindRowProps,
} from "@/components/admin/archive/report-kinds-table"
import {
  ArchiveHolds,
  NextRuns,
} from "@/components/admin/shareholding/archive-lines"
import { OtherJobs } from "@/components/admin/shareholding/other-jobs"
import { ShareholdingDayLog } from "@/components/admin/shareholding/run-log"
import { sectorTableFn } from "@/server/admin/sectors.functions"
import {
  parseAbove1NowFn,
  parseAbove5NowFn,
  parseClassificationNowFn,
  parseInvestorTypeNowFn,
  shareholdingArchiveFn,
} from "@/server/admin/shareholding.functions"
import {
  KIND_LABEL,
  PARSED_KINDS,
  type ParsedKind,
} from "@/server/shareholding/kind"

export const Route = createFileRoute("/_app/admin/shareholding")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "Shareholding archive" }]),
  },
  loader: () =>
    runLoader(
      Effect.all(
        {
          archive: loadServerFn(() => shareholdingArchiveFn()),
          sectors: loadServerFn(() => sectorTableFn()),
        },
        { concurrency: "unbounded" }
      )
    ),
  head: () => ({ meta: [{ title: "Shareholding archive · KUMORA Terminal" }] }),
  component: ShareholdingPage,
})

function ShareholdingPage() {
  const { archive, sectors } = Route.useLoaderData()
  const { totals, now } = archive
  // What each kind's row adds to its name and held dates.
  const parsed = {
    "above-5": {
      grid: { layout: "day", parseCoverage: archive.above5ParseCoverage },
      lastParseRun: archive.lastAbove5ParseRun,
      parseNow: parseAbove5NowFn,
    },
    "above-1": {
      grid: {
        layout: "month",
        parseCoverage: archive.above1ParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastAbove1ParseRun,
      parseNow: parseAbove1NowFn,
    },
    "investor-type": {
      grid: {
        layout: "month",
        parseCoverage: archive.investorTypeParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastInvestorTypeParseRun,
      parseNow: parseInvestorTypeNowFn,
    },
    "investor-classification": {
      grid: {
        layout: "month",
        parseCoverage: archive.classificationParseCoverage,
        newestFirst: true,
      },
      lastParseRun: archive.lastClassificationParseRun,
      parseNow: parseClassificationNowFn,
    },
  } as const satisfies Record<ParsedKind, unknown>
  const kinds = PARSED_KINDS.map((kind): ReportKindRowProps => ({
    ...parsed[kind],
    grid: { ...parsed[kind].grid, title: KIND_LABEL[kind] },
    held: totals.kinds[kind],
  }))
  return (
    <div className="flex flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
          Shareholding archive
        </h1>
        <p className="text-secondary-text max-w-[70ch]">
          IDX's shareholding reports: which months or days each kind holds, the
          runs that store and parse them, and the sector table.
        </p>
      </header>
      <ReportKindsTable kinds={kinds} now={now} />
      <OtherJobs
        archiveRun={{ lastRun: archive.lastRun, now }}
        sectors={sectors}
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
