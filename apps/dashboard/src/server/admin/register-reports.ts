// The register reports on /admin/disclosures, whose page (disclosures.ts)
// reads their parse runs: the coverage by period, a parse run the run log
// opens, and Parse now. Spec apinrdw/kumora#835, "Parsing and operations", and
// #849.
import { Conflict } from "@workspace/server"
import { DateTime, Effect } from "effect"

import { REGISTER_REPORTS_OFF } from "@/lib/disclosure-run-log"
import { authorizeArchive } from "@/server/admin/archive-access"
import { DISCLOSURES_PATH } from "@/server/admin/disclosures"
import { type OpenedRun, openedRun } from "@/server/admin/opened-run"
import { parseNow } from "@/server/admin/start-now"
import { timePart } from "@/server/admin/part-timing"
import type { RunId } from "@/server/archive/run"
import { readPage } from "@/server/archive/page-read"
import { isParsing } from "@/server/disclosures/parsed-categories"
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

// A run the run log opened.
export type OpenedRegisterReportRun = OpenedRun<RegisterReportResult>

export const openedRegisterReportRun = Effect.fn("openedRegisterReportRun")(
  (headers: Headers, id: RunId) =>
    openedRun(headers, "register-report run", (timedRun) =>
      readPage({ run: registerReportRunById(id) }, timedRun)
    )
)

// Starts a run now, refused while one is in progress or while parsing
// register reports is off.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
export const parseRegisterReportsNow = Effect.fn("parseRegisterReportsNow")(
  function* (headers: Headers) {
    yield* authorizeArchive(
      headers,
      "admin.run-register-report-parse",
      DISCLOSURES_PATH
    )
    if (!(yield* isParsing("register-report")))
      return yield* new Conflict({ message: REGISTER_REPORTS_OFF })
    return yield* parseNow({ start: startRegisterReportRun })
  }
)
