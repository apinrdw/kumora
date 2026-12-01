// The last register-report parse run's card, with Parse now
// (../../../server/admin/register-reports.ts).
import { IconFileAnalytics } from "@tabler/icons-react"
import { Effect } from "effect"

import { CodeRows } from "@/components/admin/archive/code-rows"
import {
  ArchiveLastRunCard,
  RunArchiveButton,
} from "@/components/admin/archive/last-run-card"
import { Callout, Note } from "@/components/admin/archive/notes"
import { count, plain } from "@/lib/format"
import { parseRegisterReportsNowFn } from "@/server/admin/register-reports.functions"
import type { RunView } from "@/server/archive/run-view"
import type { RegisterReportResult } from "@/server/register-reports/run-result"
import { PARSE_TIMES_WIB } from "@/server/shareholding/schedule"

// The reports that failed, each reason with its stocks, and whether reports
// wait for the next run.
function Detail({
  result: { failures, reportsFailed, more },
}: {
  result: RegisterReportResult
}) {
  if (reportsFailed === 0 && !more) return null
  return (
    <Callout>
      {reportsFailed > 0 && (
        <Note
          lead={Effect.runSync(
            count(
              reportsFailed,
              "register report could not be parsed.",
              "register reports could not be parsed."
            )
          )}
        >
          A failed register report keeps its earlier rows. One that was read is
          read again only by a new parser version; one the run couldn't reach
          waits for the next.
          {failures.length < reportsFailed &&
            ` The first ${Effect.runSync(plain(failures.length))}:`}
          <CodeRows
            label="Register reports not parsed"
            entries={failures.map(({ disclosure, stockCode, message }) => [
              message,
              stockCode ?? disclosure,
            ])}
          />
        </Note>
      )}
      {more && (
        <Note lead="More register reports wait for the next run.">
          The run read as many as one run reads, the newest first.
        </Note>
      )}
    </Callout>
  )
}

/**
 * The last register-report parse run, or the empty state before any, with
 * Parse now: a card of its own.
 */
export function RegisterReportRunCard({
  lastRun,
  nextRun,
  now,
}: {
  lastRun: RunView<RegisterReportResult> | undefined
  nextRun: string
  // When the page read the run, for a running run's time so far.
  now: string
}) {
  const result = lastRun?.result
  return (
    <ArchiveLastRunCard
      title="Last register-report parse run"
      emptyMessage="No register-report parse run has happened yet."
      lastRun={lastRun}
      now={now}
      stats={
        result === undefined
          ? []
          : [
              { value: result.reportsParsed, label: "Register reports parsed" },
              {
                value: result.reportsFailed,
                label: "Register reports failed",
                tone: "down",
              },
              { value: result.reportsPassedOver, label: "Passed over" },
            ]
      }
      details={result === undefined ? null : <Detail result={result} />}
      actions={
        <RunArchiveButton
          inProgress={lastRun?.inProgress ?? false}
          start={parseRegisterReportsNowFn}
          icon={IconFileAnalytics}
          variant="secondary"
        >
          Parse now
        </RunArchiveButton>
      }
      schedule={{ every: `every day at ${PARSE_TIMES_WIB}`, nextRun }}
    />
  )
}
