// What an opened run of a day log shows of its record, whatever its archive
// and kind. The archive adds its own counts.
import { Effect } from "effect"
import type { ReactNode } from "react"

import { dateTime, duration } from "@/lib/format"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { KseiTrigger } from "@/server/ksei/run-result"
import type { ArchiveTrigger } from "@/server/shareholding/run-result"

import { RunningFor } from "./archive-card"
import { Detail, DetailList } from "./detail-list"
import { NoteItem, NoteList } from "./notes"

const STARTED_BY = {
  cron: "The schedule",
  admin: "An admin",
  deep: "An admin",
} as const satisfies Record<ArchiveTrigger | KseiTrigger, string>

export function Data({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>
}

// What both run kinds record, around `children`, their own counts. A run
// records its counts when it ends.
export function RunDetails({
  run,
  now,
  children,
}: {
  run: RunView<RunBase & { readonly trigger: keyof typeof STARTED_BY }>
  now: string
  children: ReactNode
}) {
  const { id, trigger, startedAt, finishedAt, outcome, error } = run.result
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
            {Effect.runSync(
              duration(Date.parse(finishedAt) - Date.parse(startedAt))
            )}
          </Data>
        ) : outcome === "running" ? (
          <Data>
            <RunningFor run={run} now={now} />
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

// Its lists, as an archive run's own, aren't BoundedRows, which bounds what
// the server renders: an opened run loads in the browser alone.
export function ParseFailures({
  failures,
}: {
  failures: ParseRunResult["parseFailures"]
}) {
  return (
    <Detail label="Parse failures">
      <Data>{failures.length}</Data>
      {failures.length > 0 && (
        <NoteList label="Parse failures">
          {failures.map(({ date, message }) => (
            <NoteItem key={date}>
              <b className="font-data font-semibold">{date}:</b> {message}
            </NoteItem>
          ))}
        </NoteList>
      )}
    </Detail>
  )
}
