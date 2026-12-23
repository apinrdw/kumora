import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { useRef } from "react"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { cn } from "@workspace/ui/lib/utils"

import { PANES_PAGE } from "@/components/admin/archive/panes"
import { useLivePage } from "@/components/admin/archive/use-live-page"
import {
  DisclosureAllDaysCard,
  type ReadDisclosureDay,
} from "@/components/admin/disclosures/all-days-card"
import { DisclosureBackfillCard } from "@/components/admin/disclosures/backfill-card"
import { DisclosureCategoriesCard } from "@/components/admin/disclosures/categories-card"
import { DisclosureColumns } from "@/components/admin/disclosures/columns"
import { DisclosureNeedsAttention } from "@/components/admin/disclosures/needs-attention"
import { DisclosureOtherJobs } from "@/components/admin/disclosures/other-jobs"
import { OwnershipChangeCoverageCard } from "@/components/admin/disclosures/ownership-change-coverage-card"
import { DisclosureRecentDaysCard } from "@/components/admin/disclosures/recent-days-card"
import { RegisterReportCoverageCard } from "@/components/admin/disclosures/register-report-coverage-card"
import type {
  ReadAttachmentMigrationRun,
  ReadDisclosureRun,
  ReadOwnershipChangeRun,
  ReadRegisterReportRun,
} from "@/components/admin/disclosures/run-detail"
import {
  DisclosureRunLog,
  type ReadOlderRuns,
} from "@/components/admin/disclosures/run-log"
import { DisclosureStatusLine } from "@/components/admin/disclosures/status"
import { DisclosureUnavailableCard } from "@/components/admin/disclosures/unavailable-card"
import { useAttachmentRetry } from "@/components/admin/disclosures/use-attachment-retry"
import {
  logFilterOf,
  logFilterSearch,
  parseLogFilterSearch,
} from "@/lib/log-filter-search"
import { RunLogFilter } from "@/lib/disclosure-run-log"
import { attachmentMigrationRunFn } from "@/server/admin/attachment-migration.functions"
import { disclosureDayFn } from "@/server/admin/disclosure-days.functions"
import {
  disclosureRunFn,
  olderDisclosureRunsFn,
} from "@/server/admin/disclosure-runs.functions"
import { disclosureArchiveFn } from "@/server/admin/disclosures.functions"
import { retryUnavailableAttachmentFn } from "@/server/admin/disclosure-retry.functions"
import {
  ownershipChangeRunFn,
  ownershipChangesFn,
} from "@/server/admin/ownership-changes.functions"
import {
  registerReportRunFn,
  registerReportsFn,
} from "@/server/admin/register-reports.functions"
import { nextDisclosureRun } from "@/server/disclosures/schedule"

const loadPage = Effect.all(
  [
    loadServerFn(() => disclosureArchiveFn()),
    loadServerFn(() => registerReportsFn()),
    loadServerFn(() => ownershipChangesFn()),
  ],
  { concurrency: "unbounded" }
).pipe(
  Effect.map(([archive, registerReports, ownershipChanges]) => ({
    ...archive,
    registerReports,
    ownershipChanges,
  }))
)

export const Route = createFileRoute("/_app/admin/disclosures")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "Disclosures" }]),
  },
  // No loaderDeps: the filter narrows the runs already read.
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseLogFilterSearch(RunLogFilter, raw)),
  loader: () => runLoader(loadPage),
  head: () => ({ meta: [{ title: "Disclosures · KUMORA Terminal" }] }),
  component: DisclosuresPage,
})

const readDay: ReadDisclosureDay = (day) =>
  loadServerFn(() => disclosureDayFn({ data: { day } }))

const readOlderRuns: ReadOlderRuns = () =>
  loadServerFn(() => olderDisclosureRunsFn())

const readRun: ReadDisclosureRun = ({ id }) =>
  loadServerFn(() => disclosureRunFn({ data: { id } }))

const readRegisterReportRun: ReadRegisterReportRun = ({ id }) =>
  loadServerFn(() => registerReportRunFn({ data: { id } }))

const readOwnershipChangeRun: ReadOwnershipChangeRun = ({ id }) =>
  loadServerFn(() => ownershipChangeRunFn({ data: { id } }))

const readAttachmentMigrationRun: ReadAttachmentMigrationRun = ({ id }) =>
  loadServerFn(() => attachmentMigrationRunFn({ data: { id } }))

function DisclosuresPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const heading = useRef<HTMLHeadingElement>(null)
  const {
    attachmentMigrationRun,
    categories,
    coverage,
    now,
    ownershipChangeRun,
    ownershipChanges,
    parsing,
    recentAttachmentMigrationRuns,
    recentDays,
    recentOwnershipChangeRuns,
    recentRegisterReportRuns,
    recentRuns,
    registerReportRun,
    registerReports,
    status,
    unavailable,
  } = useLivePage(Route.useLoaderData(), {
    inProgress: (page) =>
      page.status.runs.running !== null ||
      page.registerReportRun.lastRun?.inProgress === true ||
      page.ownershipChangeRun.lastRun?.inProgress === true ||
      page.attachmentMigrationRun.lastRun?.inProgress === true,
    unrecorded: (page) =>
      [
        ...page.recentRuns,
        ...page.recentRegisterReportRuns,
        ...page.recentOwnershipChangeRuns,
        ...page.recentAttachmentMigrationRuns,
      ].some(({ outcome }) => outcome === "running"),
    // Only Production has a schedule.
    nextRun: ({ status: { schedule } }) =>
      schedule === null ? undefined : nextDisclosureRun,
    load: loadPage,
    landing: heading,
  })
  const retry = useAttachmentRetry(retryUnavailableAttachmentFn)
  const inProgress = status.runs.running !== null
  return (
    <div className={cn(PANES_PAGE, "flex flex-col gap-6 py-6")}>
      <header className="flex flex-col gap-1">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-[28px] leading-9 font-semibold tracking-[-0.01em]"
        >
          Disclosures
        </h1>
        <DisclosureStatusLine status={status} now={now} />
      </header>
      <DisclosureNeedsAttention
        attention={status.attention}
        newlyUnavailable={status.newlyUnavailable}
        now={now}
        inProgress={inProgress}
        retry={retry}
        landing={heading}
      />
      <DisclosureColumns
        days={
          <>
            <DisclosureBackfillCard coverage={coverage} />
            <DisclosureRecentDaysCard
              coverage={coverage}
              days={recentDays}
              runs={recentRuns}
              runsSchedule={status.schedule !== null}
              readAt={now}
              readDay={readDay}
            />
          </>
        }
        months={
          <DisclosureAllDaysCard
            coverage={coverage}
            readAt={now}
            readDay={readDay}
          />
        }
        log={
          <DisclosureRunLog
            runs={recentRuns}
            registerReports={{
              runs: recentRegisterReportRuns,
              read: readRegisterReportRun,
            }}
            ownershipChanges={{
              runs: recentOwnershipChangeRuns,
              read: readOwnershipChangeRun,
            }}
            attachmentMigrations={{
              runs: recentAttachmentMigrationRuns,
              read: readAttachmentMigrationRun,
            }}
            now={now}
            recentFrom={coverage.recentFrom}
            readOlder={readOlderRuns}
            readRun={readRun}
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
        foot={
          <>
            <DisclosureUnavailableCard
              unavailable={unavailable}
              inProgress={inProgress}
              retry={retry}
            />
            <DisclosureCategoriesCard
              categories={categories}
              parsing={parsing}
            />
            <DisclosureOtherJobs
              registerReportRun={registerReportRun}
              ownershipChangeRun={ownershipChangeRun}
              attachmentMigrationRun={attachmentMigrationRun}
              now={now}
            />
            <RegisterReportCoverageCard coverage={registerReports.coverage} />
            <OwnershipChangeCoverageCard coverage={ownershipChanges.coverage} />
          </>
        }
      />
    </div>
  )
}
