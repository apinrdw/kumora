// The register reports on /admin/disclosures: the last register-report parse
// run, Parse now, and the coverage by period. Spec apinrdw/kumora#835,
// "Parsing and operations", and #849.
import { DateTime, Effect } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { parseNow } from "@/server/admin/parse-now"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import { registerReportCoverage } from "@/server/register-reports/coverage"
import {
  lastRegisterReportRun,
  startRegisterReportRun,
} from "@/server/register-reports/runs"
import { nextParseRun } from "@/server/shareholding/schedule"

const DISCLOSURES_PATH =
  "/admin/disclosures" satisfies keyof FileRoutesByFullPath

const timed = (part: string) => timePart("register-reports", part)

export const registerReportsPage = Effect.fn("registerReportsPage")(function* (
  headers: Headers
) {
  yield* authorizeArchive(
    headers,
    "admin.view-disclosure-archive",
    DISCLOSURES_PATH
  ).pipe(timed("authorize"))
  const now = yield* DateTime.now
  const [{ lastRun }, coverage] = yield* Effect.all(
    [
      readPage({ lastRun: lastRegisterReportRun }, timed).pipe(
        timed("reads"),
        importingAsConflict
      ),
      registerReportCoverage(now).pipe(timed("coverage")),
    ],
    { concurrency: "unbounded" }
  )
  return {
    lastRun,
    nextRun: (yield* nextParseRun(DateTime.toDateUtc(now))).toISOString(),
    now: DateTime.formatIso(now),
    coverage,
  }
})

// Starts a run now, refused while one is in progress.
export const parseRegisterReportsNow = Effect.fn("parseRegisterReportsNow")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.run-register-report-parse",
      DISCLOSURES_PATH
    )
    return yield* parseNow({ start: startRegisterReportRun })
  }
)
