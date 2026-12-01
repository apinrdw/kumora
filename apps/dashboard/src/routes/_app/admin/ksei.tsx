import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import { KseiStatusLine } from "@/components/admin/ksei/archive-status"
import { KseiJobs } from "@/components/admin/ksei/jobs"
import {
  KseiArchiveHolds,
  MonthsWall,
} from "@/components/admin/ksei/months-wall"
import { KseiNeedsAttention } from "@/components/admin/ksei/needs-attention"
import { KseiDayLog } from "@/components/admin/ksei/run-log"
import { kseiArchiveFn } from "@/server/admin/ksei.functions"

export const Route = createFileRoute("/_app/admin/ksei")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "KSEI archive" }]),
  },
  loader: () => runLoader(loadServerFn(() => kseiArchiveFn())),
  head: () => ({ meta: [{ title: "KSEI archive · KUMORA Terminal" }] }),
  component: KseiPage,
})

function KseiPage() {
  const archive = Route.useLoaderData()
  const { status, now } = archive
  return (
    <div className="flex flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
          KSEI archive
        </h1>
        <KseiStatusLine status={status} />
      </header>
      <KseiNeedsAttention attention={status.attention} />
      <KseiJobs
        lastRun={archive.lastRun}
        lastParseRun={archive.lastParseRun}
        now={now}
      />
      <MonthsWall
        coverage={archive.coverage}
        deep={archive.lastDeepRun}
        deepEnd={archive.lastDeepEnd}
        inProgress={archive.lastRun?.inProgress ?? false}
      />
      <KseiDayLog
        runs={archive.recentRuns}
        scheduled={archive.scheduledRuns}
        now={now}
      />
      <KseiArchiveHolds totals={archive.totals} />
    </div>
  )
}
