// The KSEI archive's opened run: its record in full, a KSEI archive run's, a
// Deep backfill's or a KSEI parse run's.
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
  says,
}: {
  label: string
  // What the items mean, when there are any.
  says?: string
  items: ReadonlyArray<{ readonly key: string; readonly item: ReactNode }>
  // Sets the items in the data face.
  data?: boolean
}) {
  return (
    <Detail label={label}>
      <Data>{items.length}</Data>
      {items.length > 0 && says !== undefined && (
        <p className="text-secondary-text">{says}</p>
      )}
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
  says,
}: {
  label: string
  filenames: ReadonlyArray<string>
  says?: string
}) {
  return (
    <Listed
      label={label}
      says={says}
      data
      items={filenames.map((filename) => ({ key: filename, item: filename }))}
    />
  )
}

// The probed months without a file, a row per kind and year:
// "Securities statistics 2019: 05, 07".
function MonthsNotFound({
  monthsNotFound,
}: {
  monthsNotFound: DeepFinds["monthsNotFound"]
}) {
  const rows = KseiReportKind.literals.flatMap((kind) => {
    const months = monthsNotFound[kind]
    return [...new Set(months.map((month) => month.slice(0, 4)))].map(
      (year) => ({
        name: `${KIND_LABEL[kind]} ${year}`,
        months: months.filter((month) => month.startsWith(year)),
      })
    )
  })
  return (
    <Detail label="Months not found">
      <Data>{rows.reduce((sum, { months }) => sum + months.length, 0)}</Data>
      {rows.length > 0 && (
        <NoteList label="Months not found">
          {rows.map(({ name, months }) => (
            <NoteItem key={name}>
              <b className="font-semibold">{name}:</b>{" "}
              <span className="font-data text-xs">
                {months.map((month) => month.slice(5)).join(", ")}
              </span>
            </NoteItem>
          ))}
        </NoteList>
      )}
    </Detail>
  )
}

function Finds({
  deep: { foundFromSeed, foundByProbing, monthsNotFound, probeFailures },
}: {
  deep: DeepFinds
}) {
  return (
    <>
      {/* Decision: old run records keep the files found from the seed
          (apps/dashboard/docs/adr/0052-old-run-records-still-decode.md) */}
      {foundFromSeed !== undefined && (
        <Filenames label="Found from the seed" filenames={foundFromSeed} />
      )}
      <Filenames label="Found by probing" filenames={foundByProbing} />
      <MonthsNotFound monthsNotFound={monthsNotFound} />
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
      <Filenames
        label="MD5 differs"
        filenames={result.md5Mismatches}
        says={
          result.md5Mismatches.length === 1
            ? "Its MD5 differs from KSEI's ETag. It was stored anyway."
            : "Their MD5s differ from KSEI's ETags. They were stored anyway."
        }
      />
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
    <OpenedRun
      run={run}
      load={loadRun}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {(opened) => <OpenedDetails opened={opened} />}
    </OpenedRun>
  )
}
