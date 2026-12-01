// The shareholding archive's opened run: its record in full, an archive run's
// or a parse run's.
import { loadServerFn } from "@workspace/server/loader"

import { Detail } from "@/components/admin/archive/detail-list"
import { NoteItem, NoteList } from "@/components/admin/archive/notes"
import { OpenedRun } from "@/components/admin/archive/opened-run"
import { Data, RunDetails } from "@/components/admin/archive/run-details"
import type { DayLogRun } from "@/lib/day-log"
import { shareholdingRunFn } from "@/server/admin/shareholding.functions"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import { PARSED_UNIT, type ParsedKind } from "@/server/shareholding/kind"
import {
  type OpenedRun as Opened,
  PARSED_KIND,
} from "@/server/shareholding/logged-runs"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

const loadRun = ({ kind, id }: Pick<DayLogRun, "kind" | "id">) =>
  loadServerFn(() => shareholdingRunFn({ data: { kind, id } }))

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
