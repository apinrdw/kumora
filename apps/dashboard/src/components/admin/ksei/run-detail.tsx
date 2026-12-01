// The KSEI archive's opened run: its record in full, an archive run's, a Deep
// backfill's or a parse run's.
import { loadServerFn } from "@workspace/server/loader"
import type { ReactNode } from "react"

import { Detail } from "@/components/admin/archive/detail-list"
import { NoteItem, NoteList } from "@/components/admin/archive/notes"
import { OpenedRun } from "@/components/admin/archive/opened-run"
import {
  Data,
  ParseFailures,
  RunDetails,
} from "@/components/admin/archive/run-details"
import type { DayLogRun } from "@/lib/day-log"
import { kseiRunFn } from "@/server/admin/ksei.functions"
import { KIND_LABEL, KseiReportKind } from "@/server/ksei/kind"
import type { OpenedKseiRun } from "@/server/ksei/logged-runs"
import type { DeepFinds, KseiRunResult } from "@/server/ksei/run-result"

const loadRun = ({ kind, id }: Pick<DayLogRun, "kind" | "id">) =>
  loadServerFn(() => kseiRunFn({ data: { kind, id } }))

// How long a list is, then its items.
function Listed({
  label,
  items,
  data = false,
}: {
  label: string
  items: ReadonlyArray<{ readonly key: string; readonly item: ReactNode }>
  // Sets the items in the data face.
  data?: boolean
}) {
  return (
    <Detail label={label}>
      <Data>{items.length}</Data>
      {items.length > 0 && (
        <NoteList label={label} data={data}>
          {items.map(({ key, item }) => (
            <NoteItem key={key}>{item}</NoteItem>
          ))}
        </NoteList>
      )}
    </Detail>
  )
}

function Filenames({
  label,
  filenames,
}: {
  label: string
  filenames: ReadonlyArray<string>
}) {
  return (
    <Listed
      label={label}
      data
      items={filenames.map((filename) => ({ key: filename, item: filename }))}
    />
  )
}

function Finds({
  deep: { foundFromSeed, foundByProbing, monthsNotFound, probeFailures },
}: {
  deep: DeepFinds
}) {
  return (
    <>
      <Filenames label="Found from the seed" filenames={foundFromSeed} />
      <Filenames label="Found by probing" filenames={foundByProbing} />
      {KseiReportKind.literals.map((kind) => {
        const months = monthsNotFound[kind]
        // A row per year: "2019: 05, 07".
        const years = [...new Set(months.map((month) => month.slice(0, 4)))]
        return (
          <Detail key={kind} label={`${KIND_LABEL[kind]} not found`}>
            <Data>{months.length}</Data>
            {months.length > 0 && (
              <NoteList label={`${KIND_LABEL[kind]} not found`} data>
                {years.map((year) => (
                  <NoteItem key={year}>
                    {year}:{" "}
                    {months
                      .filter((month) => month.startsWith(year))
                      .map((month) => month.slice(5))
                      .join(", ")}
                  </NoteItem>
                ))}
              </NoteList>
            )}
          </Detail>
        )
      })}
      <Listed
        label="Probes failed"
        items={probeFailures.map(({ kind, year, message }) => ({
          key: `${kind}-${year}`,
          item: (
            <>
              <b className="font-semibold">
                {KIND_LABEL[kind]} {year}:
              </b>{" "}
              {message}
            </>
          ),
        }))}
      />
    </>
  )
}

function ArchiveCounts({ result }: { result: KseiRunResult }) {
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
      <Filenames label="Not stored" filenames={result.notStored} />
      <Listed
        label="Listings not read"
        items={result.listingFailures.map(({ kind, message }) => ({
          key: kind,
          item: (
            <>
              <b className="font-semibold">{KIND_LABEL[kind]}:</b> {message}
            </>
          ),
        }))}
      />
      <Filenames label="MD5 differs" filenames={result.md5Mismatches} />
      {result.deep !== null && <Finds deep={result.deep} />}
    </>
  )
}

function OpenedDetails({ opened }: { opened: OpenedKseiRun }) {
  const { run, now } = opened
  return (
    <RunDetails run={run} now={now}>
      {opened.kind === "archive" ? (
        <ArchiveCounts result={opened.run.result} />
      ) : (
        <>
          <Detail label="Months parsed">
            <Data>{opened.run.result.monthsParsed}</Data>
          </Detail>
          <ParseFailures failures={opened.run.result.parseFailures} />
        </>
      )}
    </RunDetails>
  )
}

export function KseiRunDetail({ run }: { run: DayLogRun }) {
  return (
    <OpenedRun run={run} load={loadRun}>
      {(opened) => <OpenedDetails opened={opened} />}
    </OpenedRun>
  )
}
