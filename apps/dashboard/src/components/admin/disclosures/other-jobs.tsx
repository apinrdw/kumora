// The Disclosures page's jobs beside the disclosure run: the register-report
// and ownership-change parse runs, each with Parse now, and the attachment
// migration run, with Migrate now.
import {
  IconFileAnalytics,
  IconFiles,
  IconUserDollar,
} from "@tabler/icons-react"
import { Effect } from "effect"

import { ArchiveTable } from "@/components/admin/archive/archive-table"
import { JOB_COLUMNS, JobRow } from "@/components/admin/archive/job-row"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { plain } from "@/lib/format"
import {
  ATTACHMENT_MIGRATION_JOB,
  OWNERSHIP_CHANGE_JOB,
  OWNERSHIP_CHANGES_OFF,
  overCapOf,
  REGISTER_REPORT_JOB,
  REGISTER_REPORTS_OFF,
  spendDollars,
  spendNeurons,
} from "@/lib/disclosure-run-log"
import { migrateAttachmentsNowFn } from "@/server/admin/attachment-migration.functions"
import { parseOwnershipChangesNowFn } from "@/server/admin/ownership-changes.functions"
import { parseRegisterReportsNowFn } from "@/server/admin/register-reports.functions"
import type { RunBase } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
import type { OwnershipChangeResult } from "@/server/ownership-changes/run-result"
import type { RegisterReportResult } from "@/server/register-reports/run-result"

import { MORE_WAIT } from "./register-report-notes"
import { MORE_TO_MOVE } from "./run-detail"

// "940 parsed, 2 failed, 3 passed over"
const resultOf = Effect.fnUntraced(function* ({
  reportsParsed,
  reportsFailed,
  reportsPassedOver,
}: RegisterReportResult) {
  return [
    `${yield* plain(reportsParsed)} parsed`,
    `${yield* plain(reportsFailed)} failed`,
    `${yield* plain(reportsPassedOver)} passed over`,
  ].join(", ")
})

const MORE_CHANGES_WAIT =
  "More ownership changes wait for the next run: it read as many as one run reads, the newest first."

// "12 parsed, 1 not adding up, 0 failed, 2 waiting"
const readOf = Effect.fnUntraced(function* ({
  changesParsed,
  changesNotAddingUp,
  changesFailed,
  changesWaiting,
}: OwnershipChangeResult) {
  return [
    `${yield* plain(changesParsed)} parsed`,
    `${yield* plain(changesNotAddingUp)} not adding up`,
    `${yield* plain(changesFailed)} failed`,
    `${yield* plain(changesWaiting)} waiting`,
  ].join(", ")
})

// "99,999 moved, 1 failed"
const movedOf = Effect.fnUntraced(function* ({
  attachmentsMoved,
  attachmentsFailed,
}: AttachmentMigrationResult) {
  return `${yield* plain(attachmentsMoved)} moved, ${yield* plain(attachmentsFailed)} failed`
})

// A parse run's row: its last run, when the schedule next starts one (null
// where none runs, or while its category's parsing is off), and whether
// parsing is on: off, Parse now is disabled.
interface ParseJob<Result extends RunBase> {
  readonly lastRun: RunView<Result> | undefined
  readonly nextRun: string | null
  readonly parsing: boolean
}

/** The last register-report and ownership-change parse runs and their Parse
 * now, and the last attachment migration run and Migrate now. */
export function DisclosureOtherJobs({
  registerReportRun: { lastRun, nextRun, parsing },
  ownershipChangeRun,
  attachmentMigrationRun,
  now,
}: {
  registerReportRun: ParseJob<RegisterReportResult>
  ownershipChangeRun: ParseJob<OwnershipChangeResult> & {
    // Workers AI's spend on the WIB day, and the daily cap, in ticks of 1e-10 USD.
    readonly spentToday: number
    readonly capTicks: number
  }
  // No schedule starts one.
  attachmentMigrationRun: {
    readonly lastRun: RunView<AttachmentMigrationResult> | undefined
  }
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  return (
    <ArchiveTable title="Other jobs" columns={JOB_COLUMNS}>
      <JobRow
        name={REGISTER_REPORT_JOB}
        description="Reads the ultimate beneficial owners each names"
        lastRun={lastRun}
        nextRun={nextRun}
        now={now}
        result={(result) => (
          <>
            <span className="num">{Effect.runSync(resultOf(result))}</span>
            {result.more && <p className="text-secondary-text">{MORE_WAIT}</p>}
          </>
        )}
        action={
          <RowRunAction
            label="Parse now"
            job={REGISTER_REPORT_JOB}
            icon={IconFileAnalytics}
            inProgress={lastRun?.inProgress ?? false}
            off={parsing ? undefined : REGISTER_REPORTS_OFF}
            start={parseRegisterReportsNowFn}
          />
        }
      />
      <JobRow
        name={OWNERSHIP_CHANGE_JOB}
        description={`Reads each holder's trades by rules, other layouts with Workers AI, at most ${Effect.runSync(spendNeurons(ownershipChangeRun.capTicks))} of Workers AI a day`}
        lastRun={ownershipChangeRun.lastRun}
        nextRun={ownershipChangeRun.nextRun}
        now={now}
        result={(result) => (
          <>
            <span className="num">{Effect.runSync(readOf(result))}</span>
            <p className="text-secondary-text">
              Workers AI cost {Effect.runSync(spendDollars(result.costTicks))}{" "}
              this run, and{" "}
              {Effect.runSync(spendDollars(ownershipChangeRun.spentToday))}{" "}
              today.
            </p>
            {result.changesOverCap > 0 && (
              <p className="text-secondary-text">
                {Effect.runSync(overCapOf(result.changesOverCap))}
              </p>
            )}
            {result.more && (
              <p className="text-secondary-text">{MORE_CHANGES_WAIT}</p>
            )}
          </>
        )}
        action={
          <RowRunAction
            label="Parse now"
            job={OWNERSHIP_CHANGE_JOB}
            icon={IconUserDollar}
            inProgress={ownershipChangeRun.lastRun?.inProgress ?? false}
            off={ownershipChangeRun.parsing ? undefined : OWNERSHIP_CHANGES_OFF}
            start={parseOwnershipChangesNowFn}
          />
        }
      />
      <JobRow
        name={ATTACHMENT_MIGRATION_JOB}
        description="Keeps each attachment stored before pointers once, by its SHA-256"
        lastRun={attachmentMigrationRun.lastRun}
        now={now}
        result={(result) => (
          <>
            <span className="num">{Effect.runSync(movedOf(result))}</span>
            {result.more && (
              <p className="text-secondary-text">{MORE_TO_MOVE}</p>
            )}
          </>
        )}
        action={
          <RowRunAction
            label="Migrate now"
            job={ATTACHMENT_MIGRATION_JOB}
            icon={IconFiles}
            inProgress={attachmentMigrationRun.lastRun?.inProgress ?? false}
            start={migrateAttachmentsNowFn}
          />
        }
      />
    </ArchiveTable>
  )
}
