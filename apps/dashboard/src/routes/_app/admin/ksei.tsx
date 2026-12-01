import { createFileRoute } from "@tanstack/react-router"
import { Effect } from "effect"
import { useRef } from "react"
import { loadServerFn, runLoader } from "@workspace/server/loader"

import { useLivePage } from "@/components/admin/archive/use-live-page"
import { KseiStatusLine } from "@/components/admin/ksei/archive-status"
import { KseiJobs } from "@/components/admin/ksei/jobs"
import {
  KseiArchiveHolds,
  MonthsWall,
} from "@/components/admin/ksei/months-wall"
import { KseiNeedsAttention } from "@/components/admin/ksei/needs-attention"
import { KseiDayLog } from "@/components/admin/ksei/run-log"
import { DayLogFilter } from "@/lib/day-log"
import {
  logFilterOf,
  logFilterSearch,
  parseLogFilterSearch,
} from "@/lib/log-filter-search"
import { kseiArchiveFn } from "@/server/admin/ksei.functions"

const loadPage = loadServerFn(() => kseiArchiveFn())

export const Route = createFileRoute("/_app/admin/ksei")({
  staticData: {
    feature: "admin",
    crumbs: () =>
      Effect.succeed([{ label: "Admin" }, { label: "KSEI archive" }]),
  },
  // No loaderDeps: the filter narrows the runs already read.
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseLogFilterSearch(DayLogFilter, raw)),
  loader: () => runLoader(loadPage),
  head: () => ({ meta: [{ title: "KSEI archive · KUMORA Terminal" }] }),
  component: KseiPage,
})

// The jobs and the wall beside the day log in a wide window, by the window's
// width as the wall's (months-wall.tsx) and its panel's (month-panel.tsx) own
// 3200px ones are: change them together (spec apinrdw/kumora#836, "Wide
// screens"). Classes alone, so the server's HTML is laid out and a resize
// keeps what is open.
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[2000px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[3200px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"

function KseiPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const heading = useRef<HTMLHeadingElement>(null)
  const archive = useLivePage(Route.useLoaderData(), {
    inProgress: ({ status: { waiting } }) => waiting.inProgress.length > 0,
    unrecorded: ({ recentRuns }) =>
      recentRuns.some(({ outcome }) => outcome === "running"),
    load: loadPage,
    landing: heading,
  })
  const { status, now } = archive
  return (
    <div className="flex flex-col gap-6 py-6">
      <header className="flex flex-col gap-1">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-[28px] leading-9 font-semibold tracking-[-0.01em]"
        >
          KSEI archive
        </h1>
        <KseiStatusLine status={status} />
      </header>
      <KseiNeedsAttention
        attention={status.attention}
        runs={archive.recentRuns}
      />
      <div className={COLUMNS}>
        <div className="flex min-w-0 flex-col gap-6">
          <KseiJobs
            lastRun={archive.lastRun}
            lastParseRun={archive.lastParseRun}
            now={now}
          />
          <MonthsWall
            coverage={archive.coverage}
            deep={archive.lastDeepBackfill}
            deepEnd={archive.lastDeepEnd}
            inProgress={archive.lastRun?.inProgress ?? false}
            runsSchedule={status.schedule !== null}
          />
        </div>
        <KseiDayLog
          runs={archive.recentRuns}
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
      </div>
      <KseiArchiveHolds totals={archive.totals} />
    </div>
  )
}
