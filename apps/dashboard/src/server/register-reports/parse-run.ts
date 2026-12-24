// One register-report parse run (spec apinrdw/kumora#835, "Parser"): `plan`,
// which opens the run's record, a `plan:<month>` step a month, which list the
// disclosure archive's register reports not yet read, one `parse:<n>` step per REPORTS_PER_STEP of them, then `summary`. It reads the
// archive alone, never IDX. A report it can't parse fails alone; a later run
// reads it again only under a new parser version, or once its current
// revision's main file is another stored file.
import { WibDate } from "@workspace/relay"
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { DateTime, Effect, Result } from "effect"

import type { Month } from "@/domain/holdings"

import type { ArchiveDb } from "../archive/archive-db.ts"
import type { ArchiveBucket } from "../archive/bucket.ts"
import { failingRun } from "../archive/failing-run.ts"
import { sha256Hex } from "../archive/hash.ts"
import { type Run, runError } from "../archive/run.ts"
import { blobSha256, readFile } from "../disclosures/attachment-file.ts"
import {
  mainAttachmentsOf,
  otherTitledReports,
  type RegisterReport,
  registerReports,
  REPORTS_A_PAGE,
} from "../disclosures/disclosure-index.ts"
import { planByMonth } from "../disclosures/plan-months.ts"
import { type DisclosureKey, publishedAt } from "../disclosures/key.ts"
import type { HoldingsDb } from "../holdings/db.ts"
import { isRead, type ReadCandidate } from "../holdings/read-at-version.ts"
import { MAX_PDF_BYTES, PDF_TOO_LARGE } from "../holdings/pdf.ts"
import {
  FIRST_PERIOD,
  readRegisterReport,
  RegisterReportUnreadable,
} from "../holdings/register-report.ts"
import {
  type RegisterReportTrigger,
  RegisterReportResult,
  type ReportFailure,
  runningRegisterReportResult,
} from "./run-result.ts"
import { writeRegisterReportRun } from "./runs.ts"
import {
  readCandidates,
  storeFailed,
  storePassedOver,
  storeReport,
  wasParsed,
} from "./store.ts"

type ParseRun = Run<RegisterReportTrigger>

type StepServices = ArchiveBucket | ArchiveDb | HoldingsDb

// Reports one run reads, newest first; the rest wait for the next. A month
// has ~1,100, and April to November 2026 ~8,900, which take 5 runs. A `plan:`
// step's result is a month's of their keys, at most 400 KB.
export const MAX_REPORTS_PER_RUN = 2_000

// Reports one `parse:` step reads, in turn: 200 steps at
// MAX_REPORTS_PER_RUN, against a Workflow's default 10,000. Each makes 4 calls
// to the stores, at their slowest 2 seconds, and parses in ~30 ms: ~1 minute
// of the runtime's 10 at the slowest, and 0.3 seconds of its CPU.
export const REPORTS_PER_STEP = 10

// Failures a run's record keeps, of those it counts.
const MAX_FAILURES_SHOWN = 100

// Each disclosure on `page` with the SHA-256 of its main file: its first
// main attachment's, as a read takes it.
const mainFiles = Effect.fnUntraced(function* (
  page: ReadonlyArray<RegisterReport>
) {
  const files = new Map<DisclosureKey, ReadCandidate>()
  for (const { disclosure, objectKey, revision } of page)
    if (!files.has(disclosure))
      files.set(disclosure, {
        disclosure,
        file: yield* blobSha256(objectKey),
        revision,
      })
  return files
})

// The newest of the disclosures published from `from` to `through` that
// aren't read yet, or whose current main file is another than the one read,
// newest first: one more than a run reads at most. It holds that many, and a
// page of each kind.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const waitingOf = Effect.fnUntraced(function* (
  from: WibDate,
  through: WibDate
) {
  // A disclosure has one main attachment; of two, its first is read.
  let waiting: ReadonlyArray<DisclosureKey> = []
  for (const pageOf of [registerReports, otherTitledReports]) {
    let page = yield* pageOf(from, through)
    while (page.length > 0) {
      const files = yield* mainFiles(page)
      const reads = yield* readCandidates([...files.keys()])
      const unread: Array<DisclosureKey> = []
      for (const [key, candidate] of files)
        if (!(yield* isRead(reads, candidate))) unread.push(key)
      waiting = [...new Set([...waiting, ...unread])]
        .sort((a, b) => (a < b ? 1 : -1))
        .slice(0, MAX_REPORTS_PER_RUN + 1)
      page =
        page.length < REPORTS_A_PAGE
          ? []
          : yield* pageOf(from, through, page.at(-1))
    }
  }
  return waiting
})

// The first day the plan walks back to: a report published before it reports
// a period before FIRST_PERIOD, which holds no table.
const FIRST_DAY = WibDate.make(`${FIRST_PERIOD}-01`)

// The disclosures to read, newest first, and whether more wait. It walks a
// month at a time back to FIRST_DAY, each in a step of its own: a month
// takes ~16 seconds of a step's 10 minutes, and there is one more each month.
const plan = Effect.fnUntraced(function* (
  steps: WorkflowSteps<StepServices>,
  run: ParseRun
) {
  yield* steps.do(
    "plan",
    // A step's result is JSON, so it has one.
    runningRegisterReportResult(run).pipe(
      Effect.flatMap(writeRegisterReportRun),
      Effect.as(null)
    )
  )
  const { waiting, more } = yield* planByMonth(
    steps,
    run.startedAt,
    FIRST_DAY,
    MAX_REPORTS_PER_RUN,
    waitingOf
  )
  return { disclosures: waiting, more }
})

const unreadable = (message: string, period: Month | null = null) =>
  new RegisterReportUnreadable({ message, period })

// Why a file's read failed, when the parse itself broke.
// Decision: a register report's addresses are cut as its table is read
// (apps/dashboard/docs/adr/0154-a-register-reports-addresses-are-cut-as-its-table-is-read.md)
const BROKEN = "The reader broke on the register report"

// The candidate's file, through the pointer its object may be, found in the
// same read as its bytes, since an attachment migration run may move a whole
// copy at any moment (readFile). Its size is checked before it is read: a
// main attachment may be a scan of any size.
// Decision: a disclosure attachment points to its file, stored once by SHA-256
// (apps/dashboard/docs/adr/0187-a-disclosure-attachment-points-to-its-file-stored-once-by-sha-256.md)
const fileOf = Effect.fnUntraced(function* ({ objectKey }: RegisterReport) {
  const bytes = yield* readFile(objectKey, MAX_PDF_BYTES, () =>
    unreadable(PDF_TOO_LARGE)
  )
  if (bytes === undefined)
    return yield* unreadable("The disclosure archive has no such file")
  return bytes
})

// Whether a candidate's listing makes it a register report: its category's,
// not one of the possible titles of another, whose file alone says.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
const isListedAsReport = Effect.fnUntraced(function* ({
  category,
}: RegisterReport) {
  return category === "register-report"
})

// Reads one candidate, read from `file`, and stores what it holds: whether
// it was parsed, or passed over.
const parseCandidate = Effect.fnUntraced(function* (
  candidate: RegisterReport,
  file: string | null,
  now: string
) {
  const bytes = yield* fileOf(candidate)
  const sha256 = yield* sha256Hex(new Uint8Array(bytes))
  const read = yield* readRegisterReport(bytes).pipe(
    Effect.catchDefect(() => Effect.fail(unreadable(BROKEN)))
  )
  const readFrom = { ...candidate, file }
  if (read._tag === "Other") {
    if (yield* isListedAsReport(candidate))
      return yield* unreadable("The file isn't headed as a register report")
    yield* storePassedOver(readFrom, "other", null, now)
    return "passed over" as const
  }
  if (read._tag === "Early") {
    yield* storePassedOver(readFrom, "early", read.period, now)
    return "passed over" as const
  }
  // A month in the future would stay the stock's newest.
  if (read.period > candidate.day.slice(0, 7))
    return yield* unreadable(
      `The register report names a period after its publish day: ${read.period}`,
      read.period
    )
  const { stockCode } = candidate
  if (stockCode === null)
    return yield* unreadable(
      "IDX names no stock for the register report",
      read.period
    )
  const published = yield* publishedAt(candidate.disclosure)
  yield* storeReport(
    {
      disclosure: candidate.disclosure,
      day: candidate.day,
      stockCode,
      period: read.period,
      publishedAt: published,
      path: candidate.path,
      sha256,
      file,
      rows: read.rows,
    },
    now
  )
  return "parsed" as const
})

// Whether a candidate that failed to be read, at `period`, is known to be a
// register report: by its category, by the sentence that names its period,
// or by an earlier read that parsed it.
//
// Decision: a disclosure version's fields are read from what is stored, and fail no run
// (apps/dashboard/docs/adr/0153-a-disclosure-versions-fields-are-read-from-what-is-stored.md)
const isKnownReport = Effect.fnUntraced(function* (
  candidate: RegisterReport,
  period: Month | null
) {
  return (
    period !== null ||
    (yield* isListedAsReport(candidate)) ||
    (yield* wasParsed(candidate.disclosure))
  )
})

// Reads one candidate; its failure is recorded, and returned. Only a store
// that can't be reached fails it, and so its step. Its read names the file
// from the candidate's object key, as mainFiles does, so the next plan
// compares like with like.
// Decision: a disclosure version keeps every revision IDX lists
// (apps/dashboard/docs/adr/0198-a-disclosure-version-keeps-every-revision-idx-lists.md)
const settleCandidate = Effect.fnUntraced(function* (
  candidate: RegisterReport
) {
  const now = DateTime.formatIso(yield* DateTime.now)
  const file = yield* blobSha256(candidate.objectKey)
  return yield* parseCandidate(candidate, file, now).pipe(
    Effect.catchTag("RegisterReportUnreadable", ({ message, period }) =>
      Effect.gen(function* () {
        const readFrom = { ...candidate, file }
        if (!(yield* isKnownReport(candidate, period))) {
          yield* storePassedOver(readFrom, "other", null, now)
          return "passed over" as const
        }
        yield* storeFailed(readFrom, period, message, now)
        return {
          disclosure: candidate.disclosure,
          stockCode: candidate.stockCode,
          message,
        } satisfies ReportFailure
      })
    )
  )
})

// What a `parse:` step did.
interface StepParsed {
  readonly parsed: number
  readonly passedOver: number
  readonly failures: ReadonlyArray<ReportFailure>
}

const parseReports = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>
) {
  const candidates = new Map<DisclosureKey, RegisterReport>()
  for (const candidate of yield* mainAttachmentsOf(disclosures))
    if (!candidates.has(candidate.disclosure))
      candidates.set(candidate.disclosure, candidate)
  const settled = yield* Effect.forEach(candidates.values(), settleCandidate)
  return {
    parsed: settled.filter((each) => each === "parsed").length,
    passedOver: settled.filter((each) => each === "passed over").length,
    failures: settled.filter((each) => typeof each === "object"),
  } satisfies StepParsed
})

// A step that failed whole, as a store couldn't be reached: its reports
// aren't read, and the next run reads them.
const failedStep = Effect.fnUntraced(function* (
  disclosures: ReadonlyArray<DisclosureKey>,
  error: string
) {
  const message = yield* runError(error)
  return {
    parsed: 0,
    passedOver: 0,
    failures: disclosures.map((disclosure) => ({
      disclosure,
      stockCode: null,
      message,
    })),
  } satisfies StepParsed
})

const finishedResult = Effect.fnUntraced(function* (run: ParseRun) {
  return {
    ...(yield* runningRegisterReportResult(run)),
    finishedAt: DateTime.formatIso(yield* DateTime.now),
  }
})

const summary = Effect.fnUntraced(function* (
  run: ParseRun,
  steps: ReadonlyArray<StepParsed>,
  more: boolean
) {
  const failures = steps.flatMap((step) => step.failures)
  const result = RegisterReportResult.make({
    ...(yield* finishedResult(run)),
    outcome: failures.length === 0 ? "complete" : "partial",
    reportsParsed: steps.reduce((sum, { parsed }) => sum + parsed, 0),
    reportsPassedOver: steps.reduce(
      (sum, { passedOver }) => sum + passedOver,
      0
    ),
    reportsFailed: failures.length,
    failures: failures.slice(0, MAX_FAILURES_SHOWN),
    more,
  })
  yield* writeRegisterReportRun(result)
  return result
})

const recordFailure = Effect.fnUntraced(function* (
  run: ParseRun,
  error: string
) {
  yield* writeRegisterReportRun(
    RegisterReportResult.make({
      ...(yield* finishedResult(run)),
      outcome: "failed",
      error: yield* runError(error),
    })
  )
})

export const registerReportRun = Effect.fn("Register-report parse run")(
  function* (
    steps: WorkflowSteps<StepServices>,
    run: ParseRun
  ): Effect.fn.Return<RegisterReportResult, StepFailed> {
    const { disclosures, more } = yield* failingRun(
      steps,
      plan(steps, run),
      (message) => recordFailure(run, message)
    )
    const parsed: Array<StepParsed> = []
    for (let start = 0; start < disclosures.length; start += REPORTS_PER_STEP) {
      const batch = disclosures.slice(start, start + REPORTS_PER_STEP)
      const step = yield* Effect.result(
        steps.do(`parse:${start / REPORTS_PER_STEP + 1}`, parseReports(batch))
      )
      parsed.push(
        Result.isSuccess(step)
          ? step.success
          : yield* failedStep(batch, step.failure.message)
      )
    }
    return yield* steps.do("summary", summary(run, parsed, more))
  }
)
