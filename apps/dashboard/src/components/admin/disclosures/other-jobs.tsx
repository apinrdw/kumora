// The Disclosures page's job beside the disclosure run: the register-report
// parse run, with Parse now.
import { IconFileAnalytics } from "@tabler/icons-react"
import { Effect } from "effect"

import { ArchiveTable } from "@/components/admin/archive/archive-table"
import { JOB_COLUMNS, JobRow } from "@/components/admin/archive/job-row"
import { RowRunAction } from "@/components/admin/archive/row-action"
import { plain } from "@/lib/format"
import { REGISTER_REPORT_JOB } from "@/lib/disclosure-run-log"
import { parseRegisterReportsNowFn } from "@/server/admin/register-reports.functions"
import type { RunView } from "@/server/archive/run-view"
import type { RegisterReportResult } from "@/server/register-reports/run-result"

import { MORE_WAIT } from "./register-report-notes"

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

/** The last register-report parse run and Parse now. */
export function DisclosureOtherJobs({
  registerReportRun: { lastRun, nextRun },
  now,
}: {
  registerReportRun: {
    readonly lastRun: RunView<RegisterReportResult> | undefined
    // When the schedule next starts one, an ISO instant; null where none runs.
    readonly nextRun: string | null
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
            start={parseRegisterReportsNowFn}
          />
        }
      />
    </ArchiveTable>
  )
}
