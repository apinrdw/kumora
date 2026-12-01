// The KSEI archive status (GLOSSARY.md), judged from what the page read. The
// page's own reads of it are ../admin/ksei.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect } from "effect"

import { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { LastRuns } from "@/server/archive/runs"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import { kseiArchiveStatus, type KseiFacts } from "@/server/ksei/archive-status"
import type { AbsentMonth, HeldMonth, KseiMonth } from "@/server/ksei/coverage"
import type { KseiRunResult } from "@/server/ksei/run-result"

const ARCHIVE_RUN: KseiRunResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T03:00:00.000Z",
  finishedAt: "2026-12-01T03:01:12.000Z",
  outcome: "complete",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 72,
  md5Mismatches: [],
  listingFailures: [],
  notStored: [],
  error: null,
  deep: null,
}
const PARTIAL: KseiRunResult = {
  ...ARCHIVE_RUN,
  outcome: "partial",
  notStored: ["StatisEfek20261130.txt.zip"],
}
const FAILED: KseiRunResult = {
  ...ARCHIVE_RUN,
  outcome: "failed",
  error: "KSEI answered 405",
}
const FINDS: NonNullable<KseiRunResult["deep"]> = {
  foundFromSeed: [],
  foundByProbing: [],
  monthsNotFound: {
    "securities-statistics": ["2019-05"],
    "securities-holdings": [],
  },
  probeFailures: [],
}
// Partial for its failed probe alone.
const DEEP_PARTIAL: KseiRunResult = {
  ...ARCHIVE_RUN,
  id: RunId.make("deep-1796094000000"),
  trigger: "deep",
  outcome: "partial",
  deep: {
    ...FINDS,
    probeFailures: [
      { kind: "securities-holdings", year: 2021, message: "timed out" },
    ],
  },
}
const PARSE_RUN: ParseRunResult = {
  id: RunId.make("cron-2026-12-01"),
  trigger: "cron",
  startedAt: "2026-12-01T04:00:00.000Z",
  finishedAt: "2026-12-01T04:01:00.000Z",
  outcome: "complete",
  monthsParsed: 0,
  parseFailures: [],
  error: null,
}
const PARTIAL_PARSE: ParseRunResult = {
  ...PARSE_RUN,
  outcome: "partial",
  parseFailures: [{ date: "2026-11-30", message: "No sheet" }],
}

const view = <Run>(result: Run, inProgress = false) => ({
  result,
  inProgress,
  workflowStatus: null,
})

const ended = <Run extends KseiRunResult | ParseRunResult>(
  result: Run
): LastRuns<Run> => ({ last: view(result), lastFinished: view(result) })

// `rerun` is in progress after `finished`.
const rerunning = <Run extends KseiRunResult | ParseRunResult>(
  finished: Run,
  rerun: Partial<Run> = {}
): LastRuns<Run> => ({
  last: view(
    { ...finished, ...rerun, finishedAt: null, outcome: "running" as const },
    true
  ) as RunView<Run>,
  lastFinished: view(finished),
})

const held = (state: HeldMonth["state"]): HeldMonth => ({
  state,
  versions: [
    {
      date: "2026-11-30",
      sha256: "a".repeat(64),
      key: "reports/key.zip",
      archivedAt: "2026-12-01T03:00:00.000Z",
      bytes: 138_000,
    },
  ],
  parse: null,
})

const NOT_FOUND: AbsentMonth = { state: "not-found" }
const NEVER: AbsentMonth = { state: "never-looked-for", probeFailure: null }
const NOT_YET: AbsentMonth = {
  state: "not-archived-yet",
  deadline: "2026-12-07T03:00:00.000Z",
}

// `months` each as [statistics, holdings], keyed YYYY-MM.
const coverage = (
  months: Readonly<Record<string, readonly [KseiMonth, KseiMonth]>>
): KseiFacts["coverage"] => ({
  years: [
    {
      year: 2026,
      months: [
        null,
        ...Object.entries(months).map(([month, [statistics, holdings]]) => ({
          month,
          kinds: {
            "securities-statistics": statistics,
            "securities-holdings": holdings,
          },
        })),
      ],
    },
  ],
  newestEnded: "2026-11",
})

const CURRENT: KseiFacts = {
  archiveRuns: ended(ARCHIVE_RUN),
  parseRuns: ended(PARSE_RUN),
  coverage: coverage({
    "2026-10": [held("held"), held("parsed")],
    "2026-11": [held("held"), held("parsed")],
  }),
  reports: 4,
  runsSchedule: false,
  now: DateTime.makeUnsafe("2026-12-01T07:20:00.000Z"),
}

const status = (facts: Partial<KseiFacts>) =>
  kseiArchiveStatus({ ...CURRENT, ...facts })

describe("the KSEI archive status", () => {
  it.effect("is Current when each held month is parsed and no run failed", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* status({}), {
        state: "current",
        attention: [],
        waiting: { inProgress: [], toParse: [] },
        newest: "2026-11",
        due: { month: "2026-12", deadline: "2027-01-07T03:00:00.000Z" },
        schedule: null,
      })
    })
  )

  it.effect("judges no job that has never run", () =>
    Effect.gen(function* () {
      const none = { last: undefined, lastFinished: undefined }
      const { state } = yield* status({ archiveRuns: none, parseRuns: none })
      assert.strictEqual(state, "current")
    })
  )

  const PROBLEMS: ReadonlyArray<
    readonly [
      name: string,
      facts: Partial<KseiFacts>,
      attention: ReadonlyArray<unknown>,
    ]
  > = [
    [
      "a failed archive run",
      { archiveRuns: ended(FAILED) },
      [{ _tag: "ArchiveRun", run: FAILED, rerunning: false }],
    ],
    [
      "a partial archive run",
      { archiveRuns: ended(PARTIAL) },
      [{ _tag: "ArchiveRun", run: PARTIAL, rerunning: false }],
    ],
    [
      "a Deep backfill with a failed probe",
      { archiveRuns: ended(DEEP_PARTIAL) },
      [{ _tag: "ArchiveRun", run: DEEP_PARTIAL, rerunning: false }],
    ],
    [
      "a failed parse run",
      { parseRuns: ended({ ...PARSE_RUN, outcome: "failed" }) },
      [
        {
          _tag: "ParseRun",
          run: { ...PARSE_RUN, outcome: "failed" },
          rerunning: false,
        },
      ],
    ],
    [
      "a partial parse run, whose month doesn't wait",
      {
        parseRuns: ended(PARTIAL_PARSE),
        coverage: coverage({
          "2026-11": [held("held"), held("parse-failed")],
        }),
      },
      [{ _tag: "ParseRun", run: PARTIAL_PARSE, rerunning: false }],
    ],
    [
      "both jobs, the archive run first",
      { archiveRuns: ended(FAILED), parseRuns: ended(PARTIAL_PARSE) },
      [
        { _tag: "ArchiveRun", run: FAILED, rerunning: false },
        { _tag: "ParseRun", run: PARTIAL_PARSE, rerunning: false },
      ],
    ],
  ]
  for (const [name, facts, attention] of PROBLEMS)
    it.effect(`needs attention for ${name}`, () =>
      Effect.gen(function* () {
        const judged = yield* status(facts)
        assert.strictEqual(judged.state, "needs-attention")
        assert.deepStrictEqual(judged.attention, attention)
        assert.deepStrictEqual(judged.waiting, { inProgress: [], toParse: [] })
      })
    )

  it.effect("keeps a problem listed while its rerun is in progress", () =>
    Effect.gen(function* () {
      const { state, attention, waiting } = yield* status({
        archiveRuns: rerunning(DEEP_PARTIAL),
        parseRuns: rerunning(PARTIAL_PARSE),
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(attention, [
        { _tag: "ArchiveRun", run: DEEP_PARTIAL, rerunning: true },
        { _tag: "ParseRun", run: PARTIAL_PARSE, rerunning: true },
      ])
      assert.deepStrictEqual(waiting.inProgress, ["deep-backfill", "parse-run"])
    })
  )

  it.effect("judges the last finished run, not a rerun of another kind", () =>
    Effect.gen(function* () {
      const { attention } = yield* status({
        archiveRuns: rerunning(PARTIAL, { trigger: "deep" }),
      })
      assert.deepStrictEqual(attention, [
        { _tag: "ArchiveRun", run: PARTIAL, rerunning: true },
      ])
    })
  )

  it.effect("waits for a run in progress after a complete one", () =>
    Effect.gen(function* () {
      const { state, waiting } = yield* status({
        archiveRuns: rerunning(ARCHIVE_RUN),
      })
      assert.strictEqual(state, "waiting")
      assert.deepStrictEqual(waiting, {
        inProgress: ["archive-run"],
        toParse: [],
      })
    })
  )

  it.effect("waits for stale and not parsed months", () =>
    Effect.gen(function* () {
      const { state, waiting, newest } = yield* status({
        coverage: coverage({
          "2026-08": [held("held"), held("parsed")],
          "2026-09": [held("held"), held("stale")],
          "2026-10": [held("held"), held("not-parsed")],
          "2026-11": [held("held"), NOT_YET],
        }),
      })
      assert.strictEqual(state, "waiting")
      assert.deepStrictEqual(waiting, {
        inProgress: [],
        toParse: ["2026-09", "2026-10"],
      })
      assert.strictEqual(newest, "2026-08")
    })
  )

  it.effect("needs attention before it waits, and says both", () =>
    Effect.gen(function* () {
      const { state, waiting } = yield* status({
        archiveRuns: ended(PARTIAL),
        coverage: coverage({
          "2026-11": [held("held"), held("not-parsed")],
        }),
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(waiting.toParse, ["2026-11"])
    })
  )

  it.effect(
    "stays Current with months not found, never looked for or not archived yet",
    () =>
      Effect.gen(function* () {
        const { state, newest, due } = yield* status({
          coverage: coverage({
            "2026-08": [NOT_FOUND, NEVER],
            "2026-09": [NEVER, NOT_FOUND],
            "2026-10": [held("held"), held("parsed")],
            "2026-11": [NOT_YET, NOT_YET],
          }),
        })
        assert.strictEqual(state, "current")
        assert.strictEqual(newest, "2026-10")
        assert.deepStrictEqual(due, {
          month: "2026-11",
          deadline: "2026-12-07T03:00:00.000Z",
        })
      })
  )

  it.effect("gives no deadline that has passed", () =>
    Effect.gen(function* () {
      const at = (now: string) =>
        status({
          coverage: coverage({ "2026-10": [held("held"), held("parsed")] }),
          now: DateTime.makeUnsafe(now),
        })
      assert.isNotNull((yield* at("2026-12-07T02:59:59.000Z")).due)
      assert.isNull((yield* at("2026-12-07T03:00:00.000Z")).due)
    })
  )

  it.effect("has no newest month until one has both its reports", () =>
    Effect.gen(function* () {
      const { state, newest, due } = yield* status({
        coverage: coverage({ "2026-11": [NOT_YET, held("parsed")] }),
      })
      assert.strictEqual(state, "current")
      assert.isNull(newest)
      assert.isNull(due)
    })
  )

  it.effect("stays Current with MD5 differences and months not found", () =>
    Effect.gen(function* () {
      const { state, attention } = yield* status({
        archiveRuns: ended({
          ...ARCHIVE_RUN,
          trigger: "deep",
          md5Mismatches: ["BalanceposEfek20261130.zip"],
          deep: FINDS,
        }),
      })
      assert.strictEqual(state, "current")
      assert.deepStrictEqual(attention, [])
    })
  )

  // 12:00 WIB on Dec 2: the runs of 10:00 and 11:00 are past their grace.
  const NEXT_DAY = DateTime.makeUnsafe("2026-12-02T05:00:00.000Z")
  const MISSED_ARCHIVE = {
    _tag: "MissedRun",
    job: "archive",
    at: "2026-12-02T03:00:00.000Z",
    next: "2026-12-03T03:00:00.000Z",
  }
  const MISSED_PARSE = {
    _tag: "MissedRun",
    job: "parse",
    at: "2026-12-02T04:00:00.000Z",
    next: "2026-12-03T04:00:00.000Z",
  }

  it.effect("lists each job's missed run, after its last run's problem", () =>
    Effect.gen(function* () {
      const { state, attention } = yield* status({
        archiveRuns: ended(FAILED),
        parseRuns: ended(PARTIAL_PARSE),
        now: NEXT_DAY,
        runsSchedule: true,
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual<ReadonlyArray<unknown>>(attention, [
        { _tag: "ArchiveRun", run: FAILED, rerunning: false },
        MISSED_ARCHIVE,
        { _tag: "ParseRun", run: PARTIAL_PARSE, rerunning: false },
        MISSED_PARSE,
      ])
    })
  )

  it.effect("has no missed run in the 15 minutes a cron may be late", () =>
    Effect.gen(function* () {
      const at = (now: string) =>
        Effect.map(
          status({
            now: DateTime.makeUnsafe(now),
            runsSchedule: true,
          }),
          ({ attention }) => attention.map(({ _tag }) => _tag)
        )
      assert.deepStrictEqual(yield* at("2026-12-02T03:14:59.999Z"), [])
      assert.deepStrictEqual(yield* at("2026-12-02T03:15:00.000Z"), [
        "MissedRun",
      ])
    })
  )

  it.effect("counts a Deep backfill in progress then as the archive run", () =>
    Effect.gen(function* () {
      const { attention } = yield* status({
        archiveRuns: ended({
          ...DEEP_PARTIAL,
          outcome: "complete",
          startedAt: "2026-12-02T02:50:00.000Z",
          finishedAt: "2026-12-02T03:20:00.000Z",
        }),
        now: NEXT_DAY,
        runsSchedule: true,
      })
      assert.deepStrictEqual<ReadonlyArray<unknown>>(attention, [MISSED_PARSE])
    })
  )

  // A day after its start, so only that it runs says it was in progress.
  it.effect("misses no run of a job whose last run is still in progress", () =>
    Effect.gen(function* () {
      const running = { finishedAt: null, outcome: "running" as const }
      const { attention } = yield* status({
        archiveRuns: {
          last: view(
            {
              ...ARCHIVE_RUN,
              ...running,
              startedAt: "2026-12-01T01:00:00.000Z",
            },
            true
          ),
          lastFinished: undefined,
        },
        parseRuns: {
          last: view({
            ...PARSE_RUN,
            ...running,
            startedAt: "2026-12-01T01:00:00.000Z",
          }),
          lastFinished: undefined,
        },
        now: NEXT_DAY,
        runsSchedule: true,
      })
      assert.deepStrictEqual<ReadonlyArray<unknown>>(attention, [MISSED_PARSE])
    })
  )

  it.effect("has no missed run where no schedule runs", () =>
    Effect.gen(function* () {
      const { state, attention, schedule } = yield* status({ now: NEXT_DAY })
      assert.strictEqual(state, "current")
      assert.deepStrictEqual(attention, [])
      assert.isNull(schedule)
    })
  )

  it.effect("names the next parse run where a schedule runs", () =>
    Effect.gen(function* () {
      const { schedule } = yield* status({ runsSchedule: true })
      assert.deepStrictEqual(schedule, {
        nextParseRun: "2026-12-02T04:00:00.000Z",
      })
    })
  )

  it.effect("lists each kind's late months, newest first, after the runs", () =>
    Effect.gen(function* () {
      const late = (deadline: string): AbsentMonth => ({
        state: "late",
        deadline,
      })
      const { state, attention } = yield* status({
        archiveRuns: ended(FAILED),
        coverage: coverage({
          "2026-09": [late("2026-10-07T03:00:00.000Z"), held("parsed")],
          "2026-10": [
            late("2026-11-07T03:00:00.000Z"),
            late("2026-11-07T03:00:00.000Z"),
          ],
          "2026-11": [NOT_YET, NOT_YET],
        }),
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(attention, [
        { _tag: "ArchiveRun", run: FAILED, rerunning: false },
        {
          _tag: "LateReports",
          kind: "securities-statistics",
          months: [
            { month: "2026-10", deadline: "2026-11-07T03:00:00.000Z" },
            { month: "2026-09", deadline: "2026-10-07T03:00:00.000Z" },
          ],
        },
        {
          _tag: "LateReports",
          kind: "securities-holdings",
          months: [{ month: "2026-10", deadline: "2026-11-07T03:00:00.000Z" }],
        },
      ])
    })
  )

  it.effect("is Nothing archived with no report, and lists why", () =>
    Effect.gen(function* () {
      const none = {
        coverage: coverage({ "2026-11": [NOT_YET, NOT_YET] }),
        reports: 0,
      }
      const empty = yield* status({ ...none, archiveRuns: ended(FAILED) })
      assert.strictEqual(empty.state, "nothing-archived")
      assert.lengthOf(empty.attention, 1)
      const running = yield* status({
        ...none,
        archiveRuns: rerunning(ARCHIVE_RUN),
      })
      assert.strictEqual(running.state, "nothing-archived")
      assert.deepStrictEqual(running.waiting.inProgress, ["archive-run"])
    })
  )
})
