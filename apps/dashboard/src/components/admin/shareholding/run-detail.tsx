// The shareholding archive's opened run: its record in full, an archive run's,
// a parse run's or a profile snapshot run's.
import { loadServerFn } from "@workspace/server/loader"
import { Effect } from "effect"
import type { ReactNode } from "react"

import { RunningFor } from "@/components/admin/archive/archive-card"
import { Detail, DetailList } from "@/components/admin/archive/detail-list"
import { NoteItem, NoteList } from "@/components/admin/archive/notes"
import { OpenedRun } from "@/components/admin/archive/opened-run"
import type { DayLogRun } from "@/lib/day-log"
import { dateTime, duration } from "@/lib/format"
import { shareholdingRunFn } from "@/server/admin/shareholding.functions"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import { PARSED_UNIT, type ParsedKind } from "@/server/shareholding/kind"
import {
  type OpenedRun as Opened,
  PARSED_KIND,
} from "@/server/shareholding/logged-runs"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

import { CompaniesNotRead, ListsKept } from "./profile-snapshot-notes"

const loadRun = ({ kind, id }: Pick<DayLogRun, "kind" | "id">) =>
  loadServerFn(() => shareholdingRunFn({ data: { kind, id } }))

const STARTED_BY = {
  cron: "The schedule",
  admin: "An admin",
} as const satisfies Record<ArchiveRunResult["trigger"], string>

function Data({ children }: { children: ReactNode }) {
  return <span className="num">{children}</span>
}

// What every run kind records, around `children`, their own counts. A run
// records its counts when it ends.
function RunDetails({
  run,
  now,
  children,
}: {
  run: RunView<RunBase & { readonly trigger: ArchiveRunResult["trigger"] }>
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

// Its lists, as an archive run's below, aren't BoundedRows, which bounds what
// the server renders: an opened run loads in the browser alone.
function ParseFailures({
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

function ArchiveCounts({ result }: { result: ArchiveRunResult }) {
  const { notStored, other, monthsParsed, parseFailures } = result
  return (
    <>
      <Detail label="Reports added">
        <Data>{result.reportsAdded}</Data>
      </Detail>
      <Detail label="New versions">
        <Data>{result.newVersions}</Data>
      </Detail>
      <Detail label="Reports checked">
        <Data>{result.reportsChecked}</Data>
      </Detail>
      <Detail label="Not stored">
        <Data>{notStored.length}</Data>
        {notStored.length > 0 && (
          <NoteList label="Not stored" data>
            {notStored.map((url) => (
              <NoteItem key={url}>{url}</NoteItem>
            ))}
          </NoteList>
        )}
      </Detail>
      <Detail label="Under other">
        <Data>{other.length}</Data>
        {other.length > 0 && (
          <NoteList label="Under other">
            {other.map(({ sourceUrl, description }) => (
              <NoteItem key={sourceUrl}>
                {description}{" "}
                <span className="font-data text-secondary-text text-xs">
                  {sourceUrl}
                </span>
              </NoteItem>
            ))}
          </NoteList>
        )}
      </Detail>
      {monthsParsed !== undefined && (
        <Detail label="Months parsed">
          <Data>{monthsParsed}</Data>
        </Detail>
      )}
      {parseFailures !== undefined && (
        <ParseFailures failures={parseFailures} />
      )}
    </>
  )
}

function ProfileSnapshotCounts({ result }: { result: ProfileSnapshotResult }) {
  const { changed, unchanged, failures, kept } = result
  return (
    <>
      <Detail label="Companies read">
        <Data>{changed + unchanged}</Data>
      </Detail>
      <Detail label="Changed">
        <Data>{changed}</Data>
      </Detail>
      <Detail label="Unchanged">
        <Data>{unchanged}</Data>
      </Detail>
      <Detail label="Failed">
        <Data>{failures.length}</Data>
        <CompaniesNotRead failures={failures} />
      </Detail>
      <Detail label="Lists kept">
        <Data>
          {kept.reduce((lists, each) => lists + each.lists.length, 0)}
        </Data>
        <ListsKept kept={kept} />
      </Detail>
    </>
  )
}

const PARSED_LABEL = {
  day: "Days parsed",
  month: "Months parsed",
} as const satisfies Record<(typeof PARSED_UNIT)[ParsedKind], string>

function OpenedDetails({ opened }: { opened: Opened }) {
  const { run, now } = opened
  return (
    <RunDetails run={run} now={now}>
      {opened.kind === "archive" ? (
        <ArchiveCounts result={opened.run.result} />
      ) : opened.kind === "profile-snapshot" ? (
        <ProfileSnapshotCounts result={opened.run.result} />
      ) : (
        <>
          <Detail label={PARSED_LABEL[PARSED_UNIT[PARSED_KIND[opened.kind]]]}>
            <Data>{opened.run.result.monthsParsed}</Data>
          </Detail>
          <ParseFailures failures={opened.run.result.parseFailures} />
        </>
      )}
    </RunDetails>
  )
}

export function ShareholdingRunDetail({ run }: { run: DayLogRun }) {
  return (
    <OpenedRun
      run={run}
      load={loadRun}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {(opened) => <OpenedDetails opened={opened} />}
    </OpenedRun>
  )
}
