import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import {
  DisclosureAllDaysCard,
  type ReadDisclosureDay,
} from "@/components/admin/disclosures/all-days-card"
import { DisclosureBackfillCard } from "@/components/admin/disclosures/backfill-card"
import { DisclosureLastRunCard } from "@/components/admin/disclosures/last-run-card"
import { DisclosureRecentDaysCard } from "@/components/admin/disclosures/recent-days-card"
import type { ReadDisclosureRun } from "@/components/admin/disclosures/run-detail"
import {
  DisclosureRunLog,
  type ReadOlderRuns,
} from "@/components/admin/disclosures/run-log"
import { DisclosureUnavailableCard } from "@/components/admin/disclosures/unavailable-card"
import { disclosureDayFn } from "@/server/admin/disclosure-days.functions"
import {
  disclosureRunFn,
  olderDisclosureRunsFn,
} from "@/server/admin/disclosure-runs.functions"
import { disclosureArchiveFn } from "@/server/admin/disclosures.functions"
import { retryUnavailableAttachmentFn } from "@/server/admin/disclosure-retry.functions"
import { RECENT_DAYS } from "@/server/disclosures/disclosure-day"

export const Route = createFileRoute("/_app/admin/disclosures")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "Disclosures" }]),
  },
  loader: () => runLoader(loadServerFn(() => disclosureArchiveFn())),
  head: () => ({ meta: [{ title: "Disclosures · KUMORA Terminal" }] }),
  component: DisclosuresPage,
})

const readDay: ReadDisclosureDay = (day) =>
  loadServerFn(() => disclosureDayFn({ data: { day } }))

const readOlderRuns: ReadOlderRuns = () =>
  loadServerFn(() => olderDisclosureRunsFn())

const readRun: ReadDisclosureRun = ({ id }) =>
  loadServerFn(() => disclosureRunFn({ data: { id } }))

function DisclosuresPage() {
  const {
    coverage,
    lastRun,
    nextRun,
    now,
    recentDays,
    recentRuns,
    unavailable,
  } = Route.useLoaderData()
  return (
    <div className="flex flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
          Disclosures
        </h1>
        <p className="text-secondary-text max-w-[70ch] text-pretty">
          Every disclosure IDX publishes on its Keterbukaan Informasi page, in
          Indonesian and English, with every attachment, kept as published. Run
          now stores what the last {RECENT_DAYS} days added on this stage, then
          backfills the newest days not yet complete.
        </p>
      </header>
      <DisclosureLastRunCard lastRun={lastRun} nextRun={nextRun} now={now} />
      <DisclosureBackfillCard coverage={coverage} />
      <DisclosureRecentDaysCard
        coverage={coverage}
        days={recentDays}
        runs={recentRuns}
        readAt={now}
        readDay={readDay}
      />
      <DisclosureAllDaysCard
        coverage={coverage}
        readAt={now}
        readDay={readDay}
      />
      <DisclosureRunLog
        runs={recentRuns}
        now={now}
        recentFrom={coverage.recentFrom}
        readOlder={readOlderRuns}
        readRun={readRun}
      />
      <DisclosureUnavailableCard
        unavailable={unavailable}
        inProgress={lastRun?.inProgress ?? false}
        retry={retryUnavailableAttachmentFn}
      />
    </div>
  )
}
