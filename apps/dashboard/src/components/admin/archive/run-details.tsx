// What an opened run's detail shows of any run kind's record.
import { Effect } from "effect"
import type { ReactNode } from "react"

import { dateTime, duration } from "@/lib/format"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"

import { Detail, DetailList } from "./detail-list"

const STARTED_BY = {
  cron: "The schedule",
  admin: "An admin",
} as const satisfies Record<string, string>

export function Data({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>
}

/**
 * What every run records, around `children`, its kind's own counts. A run
 * records its counts when it ends.
 */
export function RunDetails({
  run: { result, workflowStatus },
  now,
  children,
}: {
  run: RunView<RunBase & { readonly trigger: keyof typeof STARTED_BY }>
  now: string
  children: ReactNode
}) {
  const { id, trigger, startedAt, finishedAt, outcome, error } = result
  const started = Date.parse(startedAt)
  return (
    <DetailList>
      <Detail label="Run">
        <span className="font-data text-xs">{id}</span>
      </Detail>
      <Detail label="Started by">{STARTED_BY[trigger]}</Detail>
      <Detail label="Started">
        <Data>{Effect.runSync(dateTime(startedAt))}</Data>
      </Detail>
      <Detail label="Took">
        {finishedAt !== null ? (
          <Data>
            {Effect.runSync(duration(Date.parse(finishedAt) - started))}
          </Data>
        ) : outcome === "running" ? (
          <Data>
            Running for {Effect.runSync(duration(Date.parse(now) - started))}
            {workflowStatus !== null && `, Workflow ${workflowStatus}`}
          </Data>
        ) : (
          "Not recorded"
        )}
      </Detail>
      {finishedAt === null ? (
        <Detail label="Counts">
          {outcome === "running" ? "Recorded when it ends" : "Not recorded"}
        </Detail>
      ) : (
        children
      )}
      {error !== null && (
        <Detail label="Error">
          <span className="text-down [overflow-wrap:anywhere]">{error}</span>
        </Detail>
      )}
    </DetailList>
  )
}
