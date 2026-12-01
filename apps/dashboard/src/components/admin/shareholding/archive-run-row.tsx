import { Effect } from "effect"
import { useId } from "react"

import {
  archiveRowGroup,
  ArchiveTableCell,
  ArchiveTableNotes,
  ArchiveTableRow,
  LastRunOutcome,
  Nothing,
} from "@/components/admin/archive/archive-table"
import { RunFailed } from "@/components/admin/archive/last-run-card"
import {
  Callout,
  Note,
  NoteItem,
  NoteList,
} from "@/components/admin/archive/notes"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { count } from "@/lib/format"
import { runArchiveNowFn } from "@/server/admin/shareholding.functions"
import type { RunView } from "@/server/archive/run-view"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

import { JobName } from "./job-name"

// What a run couldn't store, and what it archived under `other`.
function Detail({ result }: { result: ArchiveRunResult }) {
  const { notStored, other } = result
  if (notStored.length === 0 && other.length === 0) return null
  return (
    <Callout>
      {notStored.length > 0 && (
        <Note
          lead={Effect.runSync(
            count(
              notStored.length,
              "report could not be stored.",
              "reports could not be stored."
            )
          )}
        >
          The next run retries {notStored.length === 1 ? "it" : "them"}.
          <NoteList label="Not stored" data>
            {notStored.map((url) => (
              <NoteItem key={url}>{url}</NoteItem>
            ))}
          </NoteList>
        </Note>
      )}
      {other.length > 0 && (
        <Note
          lead={Effect.runSync(
            count(
              other.length,
              "report of an unknown kind",
              "reports of an unknown kind"
            )
          )}
        >
          {other.length === 1 ? "was" : "were"} archived under{" "}
          <span className="font-data text-xs">other</span>.
          <NoteList label="Archived under other">
            {other.map(({ sourceUrl, description }) => (
              <NoteItem key={sourceUrl}>
                {description}{" "}
                <span className="font-data text-secondary-text text-xs">
                  {sourceUrl}
                </span>
              </NoteItem>
            ))}
          </NoteList>
        </Note>
      )}
    </Callout>
  )
}

// "2 added, 1 new version, 147 checked, 0 not stored"
const resultOf = Effect.fnUntraced(function* ({
  reportsAdded,
  newVersions,
  reportsChecked,
  notStored,
}: ArchiveRunResult) {
  return [
    `${reportsAdded} added`,
    yield* count(newVersions, "new version", "new versions"),
    `${reportsChecked} checked`,
    `${notStored.length} not stored`,
  ].join(", ")
})

function Notes({
  result,
  columns,
}: {
  result: ArchiveRunResult
  columns: number
}) {
  const { outcome, notStored, other, error } = result
  if (outcome !== "failed" && notStored.length === 0 && other.length === 0)
    return null
  return (
    <ArchiveTableNotes columns={columns}>
      {outcome === "failed" && <RunFailed error={error} />}
      <Detail result={result} />
    </ArchiveTableNotes>
  )
}

/** The last archive run and Run now: a row of Other jobs. */
export function ArchiveRunRow({
  lastRun,
  now,
  columns,
}: {
  lastRun: RunView<ArchiveRunResult> | undefined
  // When the page read the run, for a running run's time so far.
  now: string
  columns: number
}) {
  const id = useId()
  return (
    <tbody aria-labelledby={id} className={archiveRowGroup}>
      <ArchiveTableRow
        id={id}
        name={
          <JobName description="Stores the reports IDX lists">
            Archive run
          </JobName>
        }
        action={
          <RowRunAction
            label="Run now"
            job="Archive run"
            inProgress={lastRun?.inProgress ?? false}
            start={runArchiveNowFn}
          />
        }
      >
        <ArchiveTableCell label="Last run">
          <LastRunOutcome lastRun={lastRun} now={now} />
        </ArchiveTableCell>
        <ArchiveTableCell label="Result">
          {lastRun === undefined ? (
            <Nothing />
          ) : (
            <span className="num">
              {Effect.runSync(resultOf(lastRun.result))}
            </span>
          )}
        </ArchiveTableCell>
      </ArchiveTableRow>
      {lastRun !== undefined && (
        <Notes result={lastRun.result} columns={columns} />
      )}
    </tbody>
  )
}
