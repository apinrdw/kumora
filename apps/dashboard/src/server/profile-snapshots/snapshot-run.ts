// One profile snapshot run (spec apinrdw/kumora#835, "Profile snapshots"):
// `plan`, which reads IDX's list of codes, one `read:<n>` step per
// COMPANIES_PER_STEP of them, then `summary`. Requests go one at a time,
// REQUEST_GAP apart. A company is stored before the next is asked for, so a
// step tried again asks IDX only for what its first attempt didn't store.
import { StockCode } from "@workspace/relay"
import {
  NonRetryable,
  type StepConfig,
  type StepFailed,
  type WorkflowSteps,
} from "@workspace/server"
import { DateTime, Duration, Effect, Schema } from "effect"
import type { HttpClient } from "effect/http"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { failingRun } from "../archive/failing-run.ts"
import { type Run, runError, STORE_SLOWEST_ANSWER } from "../archive/run.ts"
import { fetchProfiles, MAX_PROFILES } from "../sectors/sync.ts"
import { PROFILE_TIMEOUT, readProfile } from "./profile.ts"
import {
  type KeptLists,
  type ProfileFailure,
  ProfileSnapshotResult,
  type ProfileSnapshotTrigger,
  runningProfileSnapshot,
} from "./run-result.ts"
import { writeProfileSnapshotRun } from "./runs.ts"
import { readByRun, storeProfile } from "./store.ts"

type SnapshotRun = Run<ProfileSnapshotTrigger>

type StepServices = ArchiveDb | HttpClient.HttpClient

// The wait before every request, so also between one step's last and the
// next step's first, and between a step's attempts.
// Decision: the owner accepted IDX terms-of-use exposure for its crons
// (apps/dashboard/docs/adr/0009-the-owner-accepted-idx-s-terms-of-use-exposure.md)
const REQUEST_GAP = "1 second"

// Companies one `read:` step reads: 38 steps for IDX's 950, 200 at
// MAX_PROFILES, against a Workflow's default 10,000.
export const COMPANIES_PER_STEP = 25

// Companies that fail in a row before the run ends, as IDX being down, not
// one company's profile being odd.
export const MAX_CONSECUTIVE_FAILURES = 10

// A `read:` step's timeout: every company at its slowest in turn, each the
// gap, its request and its two calls to the store, and one call for what the
// run has read. ~15 minutes, past the runtime's 10; a usual step takes one.
const readStep = Effect.sync((): StepConfig => ({
  timeout:
    COMPANIES_PER_STEP *
      (Duration.toMillis(REQUEST_GAP) +
        Duration.toMillis(PROFILE_TIMEOUT) +
        2 * Duration.toMillis(STORE_SLOWEST_ANSWER)) +
    Duration.toMillis(STORE_SLOWEST_ANSWER),
}))

const isStockCode = Schema.is(StockCode)

// The run's `running` record, and every code IDX lists, in code order.
const plan = Effect.fnUntraced(function* (run: SnapshotRun) {
  yield* writeProfileSnapshotRun(yield* runningProfileSnapshot(run))
  const { data } = yield* fetchProfiles
  const codes = new Set<StockCode>()
  for (const { KodeEmiten } of data) {
    const code = KodeEmiten.trim()
    // The sector run, which reads the same list, reports one it can't key.
    if (isStockCode(code)) codes.add(code)
  }
  if (codes.size === 0 || codes.size > MAX_PROFILES)
    return yield* new NonRetryable({
      message: `IDX lists ${codes.size.toLocaleString("en-US")} company profiles, not between 1 and ${MAX_PROFILES.toLocaleString("en-US")}`,
    })
  return [...codes].sort()
})

// What a `read:` step did, and how it leaves the run.
interface StepRead {
  readonly changed: number
  readonly unchanged: number
  readonly failures: ReadonlyArray<ProfileFailure>
  readonly kept: ReadonlyArray<KeptLists>
  // Companies that have failed in a row, up to the step's last.
  readonly failing: number
  // Why the run ends here, or null to go on.
  readonly stopped: string | null
}

// Reads one company, REQUEST_GAP after whatever came before, and stores it.
const readCompany = Effect.fnUntraced(function* (
  run: SnapshotRun,
  code: StockCode
) {
  yield* Effect.sleep(REQUEST_GAP)
  const read = yield* readProfile(code)
  if (read._tag !== "Profile") return read
  return yield* storeProfile(run.id, code, read.lists)
})

// Reads `codes` in turn, `failing` companies before them having failed in a
// row. A company the run has read already counts as it did then.
const readCompanies = Effect.fnUntraced(function* (
  run: SnapshotRun,
  codes: ReadonlyArray<StockCode>,
  failing: number
) {
  const counts = { changed: 0, unchanged: 0, failing }
  const failures: Array<ProfileFailure> = []
  const kept: Array<KeptLists> = []
  const ended = (stopped: string | null): StepRead => ({
    ...counts,
    failures,
    kept: kept.filter(({ lists }) => lists.length > 0),
    stopped,
  })
  const alreadyRead = yield* readByRun(run.id, codes)
  for (const code of codes) {
    const read = alreadyRead.get(code) ?? (yield* readCompany(run, code))
    if (read._tag === "Refused")
      return ended(`Refused at ${code}: ${read.message}`)
    if (read._tag === "Failed") {
      counts.failing += 1
      failures.push({ code, message: read.message })
      if (counts.failing >= MAX_CONSECUTIVE_FAILURES)
        return ended(
          `${MAX_CONSECUTIVE_FAILURES} companies failed in a row, the last ${code}: ${read.message}`
        )
    } else {
      counts.failing = 0
      counts[read.changed ? "changed" : "unchanged"] += 1
      kept.push({ code, lists: read.kept })
    }
  }
  return ended(null)
})

// What a run has done so far, which its record carries.
interface RunProgress {
  companies: number
  changed: number
  unchanged: number
  readonly failures: Array<ProfileFailure>
  readonly kept: Array<KeptLists>
}

// Records the run's end: failed with `error`, else complete, or partial when
// a company failed or a list was kept for coming back empty.
const summary = Effect.fnUntraced(function* (
  run: SnapshotRun,
  progress: RunProgress,
  error: string | null
) {
  const whole = progress.failures.length === 0 && progress.kept.length === 0
  const result = ProfileSnapshotResult.make({
    ...(yield* runningProfileSnapshot(run)),
    ...progress,
    finishedAt: DateTime.formatIso(yield* DateTime.now),
    outcome: error !== null ? "failed" : whole ? "complete" : "partial",
    error: error === null ? null : yield* runError(error),
  })
  yield* writeProfileSnapshotRun(result)
  return result
})

export const profileSnapshotRun = Effect.fn("profileSnapshotRun")(function* (
  steps: WorkflowSteps<StepServices>,
  run: SnapshotRun
): Effect.fn.Return<ProfileSnapshotResult, StepFailed> {
  const progress: RunProgress = {
    companies: 0,
    changed: 0,
    unchanged: 0,
    failures: [],
    kept: [],
  }
  const orFail = <A>(step: Effect.Effect<A, StepFailed>) =>
    failingRun(steps, step, (message) => summary(run, progress, message))
  const codes = yield* orFail(steps.do("plan", plan(run)))
  progress.companies = codes.length
  const config = yield* readStep
  let failing = 0
  let stopped: string | null = null
  for (
    let start = 0;
    start < codes.length && stopped === null;
    start += COMPANIES_PER_STEP
  ) {
    const read: StepRead = yield* orFail(
      steps.do(
        `read:${start / COMPANIES_PER_STEP}`,
        readCompanies(
          run,
          codes.slice(start, start + COMPANIES_PER_STEP),
          failing
        ),
        config
      )
    )
    progress.changed += read.changed
    progress.unchanged += read.unchanged
    progress.failures.push(...read.failures)
    progress.kept.push(...read.kept)
    failing = read.failing
    stopped = read.stopped
  }
  return yield* steps.do("summary", summary(run, progress, stopped))
})
