// The register reports on /admin/disclosures, whose page (disclosures.ts)
// reads their parse runs: the coverage by period, a parse run the run log
// opens, and Parse now. Spec apinrdw/kumora#835, "Parsing and operations", and
// #849.
import { NotFound } from "@workspace/server"
import { DateTime, Effect } from "effect"

import {
  authorizeArchive,
  importingAsConflict,
} from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { parseNow } from "@/server/admin/start-now"
import { timePart } from "@/server/admin/part-timing"
import { readPage } from "@/server/archive/page-read"
import type { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import { registerReportCoverage } from "@/server/register-reports/coverage"
import type { RegisterReportResult } from "@/server/register-reports/run-result"
import {
  registerReportRunById,
  startRegisterReportRun,
} from "@/server/register-reports/runs"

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
  return {
    coverage: yield* registerReportCoverage(now).pipe(timed("coverage")),
  }
})

// A run the run log opened, with its whole record.
export interface OpenedRegisterReportRun {
  readonly run: RunView<RegisterReportResult>
  // When it was read, for a running run's time so far: an ISO instant.
  readonly now: string
}

const timedRun = (part: string) => timePart("register-report run", part)

// Read when it opens, as the log itself reads only summaries.
export const openedRegisterReportRun = Effect.fn("openedRegisterReportRun")(
  function* (headers: Headers, id: RunId) {
    yield* authorizeArchive(
      headers,
      "admin.view-disclosure-archive",
      DISCLOSURES_PATH
    ).pipe(timedRun("authorize"))
    const now = DateTime.formatIso(yield* DateTime.now)
    const { run } = yield* readPage(
      { run: registerReportRunById(id) },
      timedRun
    ).pipe(importingAsConflict)
    return run === undefined
      ? yield* new NotFound({ message: "This run is no longer recorded." })
      : ({ run, now } satisfies OpenedRegisterReportRun)
  }
)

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
