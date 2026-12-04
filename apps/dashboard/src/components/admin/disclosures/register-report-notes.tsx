// What a register-report parse run leaves, for its attention item and the run
// log's opened run.
import { Effect } from "effect"

import { CodeRows } from "@/components/admin/archive/code-rows"
import { plain } from "@/lib/format"
import type { RegisterReportResult } from "@/server/register-reports/run-result"

/** The reports that failed, each reason with its stocks. */
export function ReportsNotParsed({
  failures,
  reportsFailed,
}: Pick<RegisterReportResult, "failures" | "reportsFailed">) {
  if (reportsFailed === 0) return null
  return (
    <>
      {failures.length < reportsFailed && (
        <p className="num mt-1 text-xs leading-[18px] text-muted-foreground">
          The first {Effect.runSync(plain(failures.length))}:
        </p>
      )}
      <CodeRows
        label="Register reports not parsed"
        entries={failures.map(({ disclosure, stockCode, message }) => [
          message,
          stockCode ?? disclosure,
        ])}
      />
    </>
  )
}

/** Why reports wait, of a run that left some. */
export const MORE_WAIT =
  "More register reports wait for the next run: it read as many as one run reads, the newest first."
