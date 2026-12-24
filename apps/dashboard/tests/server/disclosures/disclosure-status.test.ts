// The Disclosure status (GLOSSARY.md), judged from what the page read. What
// is stuck, and the page's own reads, are ../admin/disclosures.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { RunId, type RunOutcome } from "@/server/archive/run"
import {
  type DisclosureFacts,
  disclosureStatus,
  type DisclosureStatus,
} from "@/server/disclosures/disclosure-status"
import { DisclosureKey } from "@/server/disclosures/key"
import type {
  DisclosureRunResult,
  DisclosureRunSummary,
} from "@/server/disclosures/run-result"
import type {
  OwnershipChangeResult,
  OwnershipChangeSummary,
} from "@/server/ownership-changes/run-result"
import type { RegisterReportResult } from "@/server/register-reports/run-result"
import type { StuckDay } from "@/server/disclosures/stuck"

const NOW = "2026-12-01T09:31:00.000Z"

// `ms` before NOW.
const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString()
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// A run that ended `endedAgo` before NOW, after a minute.
const run = (
  endedAgo: number,
  outcome: RunOutcome,
  fields: Partial<DisclosureRunResult> = {}
): DisclosureRunResult => ({
  id: RunId.make(`cron-${endedAgo}`),
  trigger: "cron",
  startedAt: ago(endedAgo + MINUTE),
  finishedAt: ago(endedAgo),
  outcome,
  days: [],
  backfillDays: [],
  unlistedDays: [],
  fieldsFilled: 0,
  versionsAdded: 0,
  revisionsAdded: 0,
  entriesSkipped: 0,
  skipped: [],
  attachmentsStored: 0,
  attachmentsWaiting: 0,
  notStored: [],
  error: outcome === "failed" ? "IDX answered 503" : null,
  ...fields,
})

const running = (startedAgo: number) =>
  run(0, "running", { startedAt: ago(startedAgo), finishedAt: null })

const summaryOf = (result: DisclosureRunResult): DisclosureRunSummary => ({
  id: result.id,
  trigger: result.trigger,
  startedAt: result.startedAt,
  finishedAt: result.finishedAt,
  outcome: result.outcome,
  versionsAdded: result.versionsAdded,
  revisionsAdded: result.revisionsAdded,
  entriesSkipped: result.entriesSkipped,
  attachmentsStored: result.attachmentsStored,
  notStoredCount: result.notStored.length,
  unlistedCount: result.unlistedDays.length,
})

// The stage's runs, newest first.
const runs = (
  ...results: ReadonlyArray<DisclosureRunResult>
): Pick<DisclosureFacts, "runs" | "recentRuns"> => {
  const view = (result: DisclosureRunResult | undefined) =>
    result && {
      result,
      inProgress: result.outcome === "running",
      workflowStatus: null,
    }
  return {
    runs: {
      last: view(results[0]),
      lastFinished: view(results.find(({ outcome }) => outcome !== "running")),
    },
    recentRuns: results.map(summaryOf),
  }
}

const CURRENT: DisclosureFacts = {
  ...runs(run(MINUTE, "complete")),
  earliestDay: WibDate.make("2023-07-03"),
  recentWaiting: 0,
  backfillLeft: 0,
  olderRules: 0,
  stuck: [],
  stuckPaths: [],
  unavailable: { total: 0, newly: 0, attachments: [] },
  registerReportRuns: { last: undefined, lastFinished: undefined },
  registerReportsParsing: true,
  ownershipChangeRuns: { last: undefined, lastFinished: undefined },
  recentOwnershipChangeRuns: [],
  ownershipChangesParsing: true,
  workersAiAnsweredAt: null,
  now: DateTime.makeUnsafe(NOW),
  runsSchedule: true,
}

const reportRun = (outcome: RunOutcome): RegisterReportResult => ({
  id: RunId.make("cron-reports"),
  trigger: "cron",
  startedAt: ago(HOUR),
  finishedAt: ago(HOUR),
  outcome,
  reportsParsed: 0,
  reportsPassedOver: 0,
  reportsFailed: 0,
  failures: [],
  more: false,
  error: null,
})

const reportRuns = (
  finished: RegisterReportResult,
  rerunning = false
): Pick<DisclosureFacts, "registerReportRuns"> => {
  const view = (result: RegisterReportResult, inProgress = false) => ({
    result,
    inProgress,
    workflowStatus: null,
  })
  return {
    registerReportRuns: {
      last: rerunning
        ? view(
            {
              ...finished,
              startedAt: ago(0),
              finishedAt: null,
              outcome: "running",
            },
            true
          )
        : view(finished),
      lastFinished: view(finished),
    },
  }
}

const STUCK: StuckDay = {
  day: WibDate.make("2026-11-28"),
  attachments: {
    total: 2,
    since: ago(30 * HOUR),
    downloads: 1,
    unavailableFrom: ago(-5 * DAY),
  },
  unlisted: null,
}

// IDX's last answer for it is `lastStatus`; null when its download failed
// with no answer.
const unavailable = (
  unavailableAgo: number,
  lastStatus: number | null = 503
): DisclosureFacts["unavailable"]["attachments"][number] => ({
  disclosure: DisclosureKey.make("20261102090000-B/2"),
  path: "/StaticData/d.pdf",
  day: WibDate.make("2026-11-02"),
  firstFailedAt: ago(unavailableAgo + 7 * DAY),
  unavailableAt: ago(unavailableAgo),
  lastError:
    lastStatus === null ? "IDX couldn't be read" : `IDX answered ${lastStatus}`,
  lastStatus,
})

// The newest unavailable attachments, as the page's read counts them.
const unavailables = (
  newly: number,
  ...agos: ReadonlyArray<number>
): Pick<DisclosureFacts, "unavailable"> => ({
  unavailable: {
    total: agos.length,
    newly,
    attachments: agos.map((each) => unavailable(each)),
  },
})

const status = (facts: Partial<DisclosureFacts> = {}) =>
  disclosureStatus({ ...CURRENT, ...facts })

const tags = ({ attention }: DisclosureStatus) =>
  attention.map(({ _tag }) => _tag)

interface Case {
  readonly name: string
  readonly facts: Partial<DisclosureFacts>
  readonly state: DisclosureStatus["state"]
  readonly attention?: ReadonlyArray<
    DisclosureStatus["attention"][number]["_tag"]
  >
}

const OTHER = { runsSchedule: false }
const FAILED = run(MINUTE, "failed")
const SKIPPED = { entriesSkipped: 1, skipped: ["IDX listed an entry"] }

const CASES: ReadonlyArray<Case> = [
  {
    name: "nothing waits and the backfill is done",
    facts: {},
    state: "current",
  },
  {
    name: "the last run added revisions",
    facts: runs(run(MINUTE, "complete", { revisionsAdded: 36 })),
    state: "current",
  },
  // Production's hour.
  {
    name: "Production's lists were read just under an hour ago",
    facts: runs(run(HOUR - 1, "complete")),
    state: "current",
  },
  {
    name: "Production missed its runs for an hour",
    facts: runs(run(HOUR, "complete")),
    state: "needs-attention",
    attention: ["Unread"],
  },
  {
    name: "a partial run read the lists",
    facts: runs(run(MINUTE, "failed"), run(HOUR - 1, "partial")),
    state: "waiting",
  },
  {
    name: "Production's runs failed for an hour since a partial one",
    facts: runs(FAILED, run(HOUR, "partial")),
    state: "needs-attention",
    attention: ["Unread"],
  },
  {
    name: "no run of Production ever read the lists",
    facts: runs(FAILED),
    state: "needs-attention",
    attention: ["Unread"],
  },
  // Other stages.
  {
    name: "another stage's last run is old",
    facts: { ...OTHER, ...runs(run(3 * DAY, "complete")) },
    state: "current",
  },
  {
    name: "another stage's last finished run failed",
    facts: { ...OTHER, ...runs(FAILED, run(2 * MINUTE, "complete")) },
    state: "needs-attention",
    attention: ["RunFailed"],
  },
  {
    name: "another stage's run before the last failed",
    facts: { ...OTHER, ...runs(run(MINUTE, "complete"), run(HOUR, "failed")) },
    state: "current",
  },
  {
    name: "another stage's last run was partial",
    facts: {
      ...OTHER,
      ...runs(run(MINUTE, "partial", { attachmentsWaiting: 3 })),
    },
    state: "current",
  },
  // Stuck, unavailable and skipped.
  {
    name: "a day is stuck",
    facts: { stuck: [STUCK] },
    state: "needs-attention",
    attention: ["StuckDay"],
  },
  {
    name: "an attachment became unavailable just under 7 days ago",
    facts: unavailables(1, 7 * DAY - 1),
    state: "needs-attention",
    attention: ["Unavailable"],
  },
  {
    name: "an attachment became unavailable 7 days ago",
    facts: unavailables(0, 7 * DAY),
    state: "current",
  },
  {
    name: "an attachment IDX last answered 404 became unavailable just under 7 days ago",
    facts: {
      unavailable: {
        total: 1,
        newly: 0,
        attachments: [unavailable(7 * DAY - 1, 404)],
      },
    },
    state: "current",
  },
  {
    name: "an attachment whose last download got no answer became unavailable just under 7 days ago",
    facts: {
      unavailable: {
        total: 1,
        newly: 1,
        attachments: [unavailable(7 * DAY - 1, null)],
      },
    },
    state: "needs-attention",
    attention: ["Unavailable"],
  },
  {
    name: "the last finished run skipped an entry",
    facts: runs(run(MINUTE, "partial", SKIPPED)),
    state: "needs-attention",
    attention: ["SkippedEntries"],
  },
  {
    name: "a run before the last skipped an entry",
    facts: runs(run(MINUTE, "complete"), run(HOUR, "partial", SKIPPED)),
    state: "current",
  },
  // Waiting.
  {
    name: "the recent days have an attachment waiting",
    facts: { recentWaiting: 1 },
    state: "waiting",
  },
  {
    name: "the backfill has a day left",
    facts: { backfillLeft: 1 },
    state: "waiting",
  },
  {
    name: "a disclosure is still categorized by older rules",
    facts: { olderRules: 1 },
    state: "waiting",
  },
  {
    name: "a disclosure is on older rules and a day is stuck",
    facts: { olderRules: 1, stuck: [STUCK] },
    state: "needs-attention",
    attention: ["StuckDay"],
  },
  {
    name: "a partial run only spent its budget",
    facts: {
      ...runs(run(MINUTE, "partial", { attachmentsWaiting: 900 })),
      backfillLeft: 900,
    },
    state: "waiting",
  },
  {
    name: "Needs attention outranks Waiting",
    facts: { recentWaiting: 1, backfillLeft: 1, stuck: [STUCK] },
    state: "needs-attention",
    attention: ["StuckDay"],
  },
  // A run in progress.
  {
    name: "a run is in progress over a current archive",
    facts: runs(running(MINUTE), run(15 * MINUTE, "complete")),
    state: "current",
  },
  {
    name: "a run is in progress over a waiting archive",
    facts: {
      ...runs(running(MINUTE), run(15 * MINUTE, "partial")),
      backfillLeft: 4,
    },
    state: "waiting",
  },
  {
    name: "a run is in progress since Production's hour passed",
    facts: runs(running(MINUTE), run(HOUR, "complete")),
    state: "needs-attention",
    attention: ["Unread"],
  },
  {
    name: "a run is in progress after another stage's failed one",
    facts: { ...OTHER, ...runs(running(MINUTE), FAILED) },
    state: "needs-attention",
    attention: ["RunFailed"],
  },
  {
    name: "a run is in progress after one that skipped an entry",
    facts: runs(running(0), run(MINUTE, "partial", SKIPPED)),
    state: "needs-attention",
    attention: ["SkippedEntries"],
  },
  // Register reports. NOW is after 21:15 WIB's grace only a day on.
  {
    name: "the last register-report parse run was partial",
    facts: reportRuns(reportRun("partial")),
    state: "needs-attention",
    attention: ["RegisterReports"],
  },
  {
    name: "the last register-report parse run failed, and another is in progress",
    facts: reportRuns(reportRun("failed"), true),
    state: "needs-attention",
    attention: ["RegisterReports"],
  },
  {
    name: "the last register-report parse run was complete",
    facts: reportRuns(reportRun("complete")),
    state: "current",
  },
  {
    name: "Production missed a register-report parse run",
    facts: reportRuns({
      ...reportRun("complete"),
      startedAt: ago(40 * HOUR),
      finishedAt: ago(40 * HOUR),
    }),
    state: "needs-attention",
    attention: ["MissedParse"],
  },
  {
    name: "parsing register reports is off, after a partial run",
    facts: {
      ...reportRuns(reportRun("partial")),
      registerReportsParsing: false,
    },
    state: "current",
  },
  {
    name: "parsing register reports is off, so Production started no run since",
    facts: {
      ...reportRuns({
        ...reportRun("complete"),
        startedAt: ago(40 * HOUR),
        finishedAt: ago(40 * HOUR),
      }),
      registerReportsParsing: false,
    },
    state: "current",
  },
  {
    name: "another stage started no register-report parse run since",
    facts: {
      ...OTHER,
      ...reportRuns({
        ...reportRun("complete"),
        startedAt: ago(40 * HOUR),
        finishedAt: ago(40 * HOUR),
      }),
    },
    state: "current",
  },
  // Empty.
  {
    name: "no run ever started",
    facts: { ...runs(), earliestDay: null, backfillLeft: 1200 },
    state: "nothing-archived",
  },
  {
    name: "an empty archive's first run is in progress",
    facts: { ...runs(running(0)), earliestDay: null, backfillLeft: 1200 },
    state: "nothing-archived",
  },
  {
    name: "an empty archive's first run failed",
    facts: { ...OTHER, ...runs(FAILED), earliestDay: null },
    state: "nothing-archived",
    attention: ["RunFailed"],
  },
  {
    name: "everything asks at once",
    facts: {
      ...runs(run(MINUTE, "failed", SKIPPED), run(2 * HOUR, "complete")),
      stuck: [STUCK],
      ...unavailables(1, DAY, 8 * DAY),
    },
    state: "needs-attention",
    attention: ["Unread", "StuckDay", "Unavailable", "SkippedEntries"],
  },
]

// An ownership-change parse run of `startedAgo` before NOW, a minute long,
// that left `waiting` changes for the next run, `refused` of them as Workers
// AI refused.
const changeRun = (
  startedAgo: number,
  waiting: number,
  outcome: RunOutcome = waiting > 0 ? "partial" : "complete",
  refused = waiting
): OwnershipChangeResult => ({
  id: RunId.make(`admin-${startedAgo}`),
  trigger: "admin",
  startedAt: ago(startedAgo),
  finishedAt: outcome === "running" ? null : ago(startedAgo - MINUTE),
  outcome,
  changesParsed: 0,
  changesNotAddingUp: 0,
  changesFailed: 0,
  changesWaiting: waiting,
  changesRefused: refused,
  changesOverCap: 0,
  refusalError: refused > 0 ? "Workers AI failed: 5007: No such model" : null,
  failures: [],
  costTicks: 0,
  more: false,
  error: null,
})

// The ownership-change parse runs, newest first.
const changeRuns = (
  ...results: ReadonlyArray<OwnershipChangeResult>
): Partial<DisclosureFacts> => {
  const view = (result: OwnershipChangeResult | undefined) =>
    result && {
      result,
      inProgress: result.outcome === "running",
      workflowStatus: null,
    }
  return {
    ownershipChangeRuns: {
      last: view(results[0]),
      lastFinished: view(results.find(({ outcome }) => outcome !== "running")),
    },
    recentOwnershipChangeRuns: results.map(
      (result): OwnershipChangeSummary => ({
        id: result.id,
        trigger: result.trigger,
        startedAt: result.startedAt,
        finishedAt: result.finishedAt,
        outcome: result.outcome,
        changesParsed: result.changesParsed,
        changesFailed: result.changesFailed,
        changesWaiting: result.changesWaiting,
        changesRefused: result.changesRefused,
        changesOverCap: result.changesOverCap,
      })
    ),
  }
}

describe("Workers AI refusing the ownership-change parse runs", () => {
  const refusing = (facts: Partial<DisclosureFacts>) =>
    Effect.map(status(facts), (judged) =>
      judged.attention.filter(({ _tag }) => _tag === "WorkersAiRefusing")
    )

  it.effect(
    "is judged from the runs that left changes waiting, back to one that didn't",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* refusing(
            changeRuns(
              changeRun(0, 0, "running"),
              changeRun(30 * MINUTE, 3),
              changeRun(2 * HOUR, 1),
              changeRun(DAY, 0),
              changeRun(2 * DAY, 5)
            )
          ),
          [
            {
              _tag: "WorkersAiRefusing",
              since: ago(2 * HOUR),
              runs: 2,
              error: "Workers AI failed: 5007: No such model",
            },
          ]
        )
        // A run that failed before reading ends them too.
        assert.deepStrictEqual(
          yield* refusing(
            changeRuns(
              changeRun(30 * MINUTE, 3),
              changeRun(2 * HOUR, 0, "failed"),
              changeRun(3 * HOUR, 1)
            )
          ),
          []
        )
      })
  )

  it.effect(
    "never counts changes left waiting by a stage without Workers AI, or a store down",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(
          yield* refusing(
            changeRuns(
              changeRun(30 * MINUTE, 3, "partial", 0),
              changeRun(2 * HOUR, 1, "partial", 0),
              changeRun(DAY, 2, "partial", 0)
            )
          ),
          []
        )
        // Nor do they lengthen Workers AI's own streak.
        assert.deepStrictEqual(
          yield* refusing(
            changeRuns(
              changeRun(30 * MINUTE, 3),
              changeRun(2 * HOUR, 1, "partial", 0),
              changeRun(3 * HOUR, 1)
            )
          ),
          []
        )
      })
  )

  it.effect(
    "counts from Workers AI's last answer when it came during them",
    () =>
      Effect.gen(function* () {
        const refused = changeRuns(
          changeRun(30 * MINUTE, 3),
          changeRun(2 * HOUR, 1)
        )
        assert.deepInclude(
          (yield* refusing({
            ...refused,
            workersAiAnsweredAt: ago(90 * MINUTE),
          }))[0],
          { since: ago(90 * MINUTE), runs: 2 }
        )
        assert.deepStrictEqual(
          yield* refusing({
            ...refused,
            workersAiAnsweredAt: ago(80 * MINUTE),
          }),
          []
        )
      })
  )
})

describe("the Disclosure status", () => {
  for (const { name, facts, state, attention = [] } of CASES)
    it.effect(`is ${state} when ${name}`, () =>
      Effect.gen(function* () {
        const judged = yield* status(facts)
        assert.strictEqual(judged.state, state)
        assert.deepStrictEqual(tags(judged), attention)
      })
    )

  it.effect("counts the newly unavailable past those it lists", () =>
    Effect.gen(function* () {
      const judged = yield* status(unavailables(150, DAY, 2 * DAY))
      assert.strictEqual(judged.newlyUnavailable, 150)
      assert.lengthOf(judged.attention, 2)
    })
  )

  it.effect("says what is waited for", () =>
    Effect.gen(function* () {
      const { waiting } = yield* status({
        ...runs(FAILED, run(20 * MINUTE, "partial")),
        recentWaiting: 12,
        backfillLeft: 900,
        olderRules: 3000,
      })
      assert.deepStrictEqual(waiting, {
        attachments: 12,
        backfillLeft: 900,
        olderRules: 3000,
        failed: true,
      })
    })
  )

  it.effect(
    "says since when the lists are unread, and how many runs failed since",
    () =>
      Effect.gen(function* () {
        const { attention } = yield* status(
          runs(
            running(0),
            run(MINUTE, "failed", { error: "IDX answered 500" }),
            run(30 * MINUTE, "failed"),
            run(2 * HOUR, "partial"),
            run(3 * HOUR, "failed")
          )
        )
        assert.deepStrictEqual(attention, [
          {
            _tag: "Unread",
            since: ago(2 * HOUR),
            failed: 2,
            error: "IDX answered 500",
          },
        ])
        // A run was missed, and none failed.
        assert.deepInclude(
          (yield* status(runs(run(2 * HOUR, "complete")))).attention[0],
          { since: ago(2 * HOUR), failed: 0, error: null }
        )
        assert.deepInclude((yield* status(runs(FAILED))).attention[0], {
          since: null,
          failed: 1,
        })
      })
  )

  it.effect("tells a run in progress and the last finished one", () =>
    Effect.gen(function* () {
      const spent = run(15 * MINUTE, "partial", { attachmentsWaiting: 40 })
      assert.deepStrictEqual(
        (yield* status(runs(running(MINUTE), spent))).runs,
        {
          running: ago(MINUTE),
          last: {
            startedAt: spent.startedAt,
            finishedAt: spent.finishedAt,
            outcome: "partial",
            budgetSpent: true,
          },
        }
      )
      assert.deepStrictEqual((yield* status(runs())).runs, {
        running: null,
        last: null,
      })
    })
  )

  for (const [name, fields, budgetSpent] of [
    ["only spent its budget", { attachmentsWaiting: 3 }, true],
    [
      "couldn't store a file",
      {
        notStored: [
          {
            disclosure: DisclosureKey.make("20261126090000-B/3"),
            path: "/x.pdf",
            message: "IDX answered 503",
          },
        ],
      },
      false,
    ],
    ["skipped an entry", SKIPPED, false],
    [
      "couldn't list a day",
      {
        unlistedDays: [{ day: WibDate.make("2023-07-03"), message: "IDX" }],
      },
      false,
    ],
  ] as const)
    it.effect(`tells a partial run that ${name}`, () =>
      Effect.gen(function* () {
        const judged = yield* status(runs(run(MINUTE, "partial", fields)))
        assert.strictEqual(judged.runs.last?.budgetSpent, budgetSpent)
      })
    )

  it.effect("names the next run where the stage runs the schedule", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* status()).schedule, {
        nextRun: "2026-12-01T09:45:00.000Z",
      })
      assert.isNull((yield* status(OTHER)).schedule)
    })
  )
})
