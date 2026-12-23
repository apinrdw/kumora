// The Disclosures page's jobs beside the disclosure run: the register-report
// parse run, with Parse now, and the attachment migration run, with Migrate
// now.
import { IconFileAnalytics, IconFiles } from "@tabler/icons-react"
import { Effect } from "effect"

import { ArchiveTable } from "@/components/admin/archive/archive-table"
import { JOB_COLUMNS, JobRow } from "@/components/admin/archive/job-row"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { plain } from "@/lib/format"
import {
  ATTACHMENT_MIGRATION_JOB,
  REGISTER_REPORT_JOB,
  REGISTER_REPORTS_OFF,
} from "@/lib/disclosure-run-log"
import { migrateAttachmentsNowFn } from "@/server/admin/attachment-migration.functions"
import { parseRegisterReportsNowFn } from "@/server/admin/register-reports.functions"
import type { RunView } from "@/server/archive/run-view"
import type { AttachmentMigrationResult } from "@/server/attachment-migration/run-result"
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

// "99,999 moved, 1 failed"
const movedOf = Effect.fnUntraced(function* ({
  attachmentsMoved,
  attachmentsFailed,
}: AttachmentMigrationResult) {
  return `${yield* plain(attachmentsMoved)} moved, ${yield* plain(attachmentsFailed)} failed`
})

/** The last register-report parse run and Parse now, and the last
 * attachment migration run and Migrate now. */
export function DisclosureOtherJobs({
  registerReportRun: { lastRun, nextRun, parsing },
  attachmentMigrationRun,
  now,
}: {
  registerReportRun: {
    readonly lastRun: RunView<RegisterReportResult> | undefined
    // When the schedule next starts one, an ISO instant; null where none
    // runs, or while parsing register reports is off.
    readonly nextRun: string | null
    // Whether parsing register reports is on: off, Parse now is disabled.
    readonly parsing: boolean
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
