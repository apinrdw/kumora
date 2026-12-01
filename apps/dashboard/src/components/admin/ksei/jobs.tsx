// The KSEI archive's two jobs, side by side: each one's last run and its
// action (spec apinrdw/kumora#836, "Two jobs").
import { type ReactNode, useId } from "react"

import { LastRunOutcome } from "@/components/admin/archive/archive-table"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { KseiRunResult } from "@/server/ksei/run-result"

import { JOB_NAME } from "./job"
import { ParseNowAction, RunNowAction } from "./job-actions"

function Job({
  name,
  action,
  children,
}: {
  name: string
  action: ReactNode
  // Its last run.
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 items-start justify-between gap-x-4 px-4 py-3"
    >
      <div className="min-w-0">
        <h3 id={id} className="text-sm leading-[22px] font-semibold">
          {name}
        </h3>
        <div className="flex flex-wrap items-baseline gap-x-3 text-[13px] leading-5">
          {children}
        </div>
      </div>
      <div className="shrink-0">{action}</div>
    </section>
  )
}

function Fact({ children }: { children: ReactNode }) {
  return (
    <p className="num text-xs leading-[18px] text-muted-foreground">
      {children}
    </p>
  )
}

export function KseiJobs({
  lastRun,
  lastParseRun,
  now,
}: {
  lastRun: RunView<KseiRunResult> | undefined
  lastParseRun: RunView<ParseRunResult> | undefined
  // When the page read the runs, for a running run's time so far.
  now: string
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="bg-surface @container min-w-0 rounded-md border border-border text-sm"
    >
      <h2 id={id} className="sr-only">
        Jobs
      </h2>
      <div className="grid grid-cols-[minmax(0,1fr)] divide-y divide-border @2xl:grid-cols-2 @2xl:divide-x @2xl:divide-y-0">
        <Job
          name={JOB_NAME.archive}
          action={<RunNowAction inProgress={lastRun?.inProgress ?? false} />}
        >
          <LastRunOutcome lastRun={lastRun} now={now} />
          {lastRun?.result.trigger === "deep" && <Fact>{JOB_NAME.deep}</Fact>}
          {/* A run records its counts when it ends. */}
          {lastRun !== undefined && lastRun.result.finishedAt !== null && (
            <Fact>{lastRun.result.reportsChecked} checked</Fact>
          )}
        </Job>
        <Job
          name={JOB_NAME.parse}
          action={
            <ParseNowAction inProgress={lastParseRun?.inProgress ?? false} />
          }
        >
          <LastRunOutcome lastRun={lastParseRun} now={now} />
        </Job>
      </div>
    </section>
  )
}
