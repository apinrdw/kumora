// An opened run of the Disclosures page's run log: its record in full.
import type { LoaderError } from "@workspace/server/loader"
import { Effect } from "effect"
import { Fragment, type ReactNode } from "react"

import { Detail } from "@/components/admin/archive/detail-list"
import { NoteItem, NoteList } from "@/components/admin/archive/notes"
import { OpenedRun } from "@/components/admin/archive/opened-run"
import { Data, RunDetails } from "@/components/admin/archive/run-details"
import type { DayLogRun } from "@/lib/day-log"
import {
  ATTACHMENT_MIGRATION_RUN_NAME,
  DISCLOSURE_RUN_NAME,
  OWNERSHIP_CHANGE_RUN_NAME,
  overCapOf,
  REGISTER_REPORT_RUN_NAME,
  spendDollars,
} from "@/lib/disclosure-run-log"
import { plain } from "@/lib/format"
import type { OpenedAttachmentMigrationRun } from "@/server/admin/attachment-migration"
import type { OpenedDisclosureRun } from "@/server/admin/disclosure-runs"
import type { OpenedOwnershipChangeRun } from "@/server/admin/ownership-changes"
import type { OpenedRegisterReportRun } from "@/server/admin/register-reports"
import {
  type DisclosureRunResult,
  type DisclosureRunSummary,
  MAX_NOT_STORED_SHOWN,
} from "@/server/disclosures/run-result"
import type {
  AttachmentMigrationResult,
  AttachmentMigrationSummary,
} from "@/server/attachment-migration/run-result"
import type {
  OwnershipChangeResult,
  OwnershipChangeSummary,
} from "@/server/ownership-changes/run-result"
import type {
  RegisterReportResult,
  RegisterReportSummary,
} from "@/server/register-reports/run-result"

import { MORE_WAIT, ReportsNotParsed } from "./register-report-notes"

/** Reads one run's record. */
export type ReadDisclosureRun = (
  run: Pick<DayLogRun, "id">
) => Effect.Effect<OpenedDisclosureRun, LoaderError>

/** Reads one register-report parse run's record. */
export type ReadRegisterReportRun = (
  run: Pick<DayLogRun, "id">
) => Effect.Effect<OpenedRegisterReportRun, LoaderError>

/** Reads one ownership-change parse run's record. */
export type ReadOwnershipChangeRun = (
  run: Pick<DayLogRun, "id">
) => Effect.Effect<OpenedOwnershipChangeRun, LoaderError>

/** Reads one attachment migration run's record. */
export type ReadAttachmentMigrationRun = (
  run: Pick<DayLogRun, "id">
) => Effect.Effect<OpenedAttachmentMigrationRun, LoaderError>

/** Why attachments wait, of a migration run that left some. */
export const MORE_TO_MOVE =
  "More attachments wait for the next run: it moved as many as one run moves."

function Days({
  label,
  days,
}: {
  label: string
  days: DisclosureRunResult["days"]
}) {
  return (
    <Detail label={label}>
      {days.length === 0 ? (
        "None"
      ) : (
        <span className="font-data text-xs">
          {days.map((day, index) => (
            <Fragment key={day}>
              {index > 0 && ", "}
              {/* Not broken at its hyphens. */}
              <span className="whitespace-nowrap">{day}</span>
            </Fragment>
          ))}
        </span>
      )}
    </Detail>
  )
}

function Count({ label, n }: { label: string; n: number }) {
  return (
    <Detail label={label}>
      <Data>{Effect.runSync(plain(n))}</Data>
    </Detail>
  )
}

// A count over what it counts, of which the record may name only the first.
function Named({
  label,
  text,
  rows,
}: {
  label: string
  text: string
  rows: ReadonlyArray<{ readonly key: string; readonly row: ReactNode }>
}) {
  return (
    <Detail label={label}>
      <Data>{text}</Data>
      {rows.length > 0 && (
        <NoteList label={label} data>
          {rows.map(({ key, row }) => (
            <NoteItem key={key}>{row}</NoteItem>
          ))}
        </NoteList>
      )}
    </Detail>
  )
}

function Counts({ result }: { result: DisclosureRunResult }) {
  const { notStored, unlistedDays, skipped, entriesSkipped } = result
  const more = notStored.length < MAX_NOT_STORED_SHOWN ? "" : " or more"
  return (
    <>
      <Days label="Days" days={result.days} />
      <Days label="Backfill days" days={result.backfillDays} />
      <Named
        label="Not listed"
        text={`${unlistedDays.length}`}
        rows={unlistedDays.map(({ day, message }) => ({
          key: day,
          row: `${day}: ${message}`,
        }))}
      />
      <Count label="Fields filled" n={result.fieldsFilled} />
      <Count label="Versions added" n={result.versionsAdded} />
      <Count label="Revisions added" n={result.revisionsAdded} />
      <Count label="Attachments stored" n={result.attachmentsStored} />
      <Count label="Attachments waiting" n={result.attachmentsWaiting} />
      <Named
        label="Not stored"
        text={`${notStored.length}${more}`}
        rows={notStored.map(({ disclosure, path, message }) => ({
          key: `${disclosure}${path}`,
          row: `${path} (${disclosure}): ${message}`,
        }))}
      />
      <Named
        label="Entries skipped"
        text={
          skipped.length < entriesSkipped
            ? `${Effect.runSync(plain(entriesSkipped))}, the first ${skipped.length} here`
            : `${entriesSkipped}`
        }
        // Two entries may be skipped for the same words.
        rows={skipped.map((message, index) => ({
          key: `${index}`,
          row: message,
        }))}
      />
    </>
  )
}

/** `run`'s record, read with `load`, which is stable. */
export function DisclosureRunDetail({
  run: { id, outcome },
  load,
}: {
  run: DisclosureRunSummary
  load: ReadDisclosureRun
}) {
  return (
    <OpenedRun
      run={{ kind: "archive", id, name: DISCLOSURE_RUN_NAME, outcome }}
      load={load}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {({ run, now }) => (
        <RunDetails run={run} now={now}>
          <Counts result={run.result} />
        </RunDetails>
      )}
    </OpenedRun>
  )
}

function ReportCounts({ result }: { result: RegisterReportResult }) {
  return (
    <>
      <Count label="Register reports parsed" n={result.reportsParsed} />
      <Detail label="Register reports failed">
        <Data>{Effect.runSync(plain(result.reportsFailed))}</Data>
        <ReportsNotParsed {...result} />
      </Detail>
      <Count label="Passed over" n={result.reportsPassedOver} />
      {result.more && <Detail label="Left">{MORE_WAIT}</Detail>}
    </>
  )
}

/** `run`'s record, read with `load`, which is stable. */
export function RegisterReportRunDetail({
  run: { id, outcome },
  load,
}: {
  run: RegisterReportSummary
  load: ReadRegisterReportRun
}) {
  return (
    <OpenedRun
      run={{
        kind: "parse-register-report",
        id,
        name: REGISTER_REPORT_RUN_NAME,
        outcome,
      }}
      load={load}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {({ run, now }) => (
        <RunDetails run={run} now={now}>
          <ReportCounts result={run.result} />
        </RunDetails>
      )}
    </OpenedRun>
  )
}

function ChangeCounts({ result }: { result: OwnershipChangeResult }) {
  const { failures } = result
  const troubled = result.changesFailed + result.changesWaiting
  return (
    <>
      <Count label="Ownership changes parsed" n={result.changesParsed} />
      <Count label="Not adding up" n={result.changesNotAddingUp} />
      <Count label="Failed" n={result.changesFailed} />
      <Named
        label="Left waiting"
        text={
          failures.length < troubled
            ? `${Effect.runSync(plain(result.changesWaiting))}, the first ${failures.length} failed or waiting here`
            : Effect.runSync(plain(result.changesWaiting))
        }
        rows={failures.map(({ disclosure, stockCode, message }) => ({
          key: disclosure,
          row: `${stockCode ?? disclosure}: ${message}`,
        }))}
      />
      <Detail label="Workers AI spent">
        <Data>{Effect.runSync(spendDollars(result.costTicks))}</Data>
      </Detail>
      {result.changesOverCap > 0 && (
        <Detail label="Over the cap">
          {Effect.runSync(overCapOf(result.changesOverCap))}
        </Detail>
      )}
      {result.more && (
        <Detail label="Left">
          More ownership changes wait for the next run: it read as many as one
          run reads, the newest first.
        </Detail>
      )}
    </>
  )
}

/** `run`'s record, read with `load`, which is stable. */
export function OwnershipChangeRunDetail({
  run: { id, outcome },
  load,
}: {
  run: OwnershipChangeSummary
  load: ReadOwnershipChangeRun
}) {
  return (
    <OpenedRun
      run={{
        kind: "parse-ownership-change",
        id,
        name: OWNERSHIP_CHANGE_RUN_NAME,
        outcome,
      }}
      load={load}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {({ run, now }) => (
        <RunDetails run={run} now={now}>
          <ChangeCounts result={run.result} />
        </RunDetails>
      )}
    </OpenedRun>
  )
}

function MigrationCounts({ result }: { result: AttachmentMigrationResult }) {
  const { failures, attachmentsFailed } = result
  return (
    <>
      <Count label="Attachments moved" n={result.attachmentsMoved} />
      <Named
        label="Not moved"
        text={
          failures.length < attachmentsFailed
            ? `${Effect.runSync(plain(attachmentsFailed))}, the first ${failures.length} here`
            : Effect.runSync(plain(attachmentsFailed))
        }
        rows={failures.map(({ disclosure, path, message }) => ({
          key: `${disclosure}${path}`,
          row: `${path} (${disclosure}): ${message}`,
        }))}
      />
      {result.more && <Detail label="Left">{MORE_TO_MOVE}</Detail>}
    </>
  )
}

/** `run`'s record, read with `load`, which is stable. */
export function AttachmentMigrationRunDetail({
  run: { id, outcome },
  load,
}: {
  run: AttachmentMigrationSummary
  load: ReadAttachmentMigrationRun
}) {
  return (
    <OpenedRun
      run={{
        kind: "migrate-attachments",
        id,
        name: ATTACHMENT_MIGRATION_RUN_NAME,
        outcome,
      }}
      load={load}
      inProgress={({ run: { inProgress } }) => inProgress}
    >
      {({ run, now }) => (
        <RunDetails run={run} now={now}>
          <MigrationCounts result={run.result} />
        </RunDetails>
      )}
    </OpenedRun>
  )
}
