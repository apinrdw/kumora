// The Archive status (GLOSSARY.md), judged from what the page read. The
// page's own reads of it are ../admin/shareholding.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { StockCode } from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { LastRuns } from "@/server/archive/runs"
import type {
  AbsentReport,
  ParseCoverageState,
} from "@/server/holdings/parse-coverage"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import type { ProfileSnapshotResult } from "@/server/profile-snapshots/run-result"
import {
  type ArchiveFacts,
  archiveStatus,
  type Attention,
} from "@/server/shareholding/archive-status"
import type { ArchiveRunResult } from "@/server/shareholding/run-result"

const ARCHIVE_RUN: ArchiveRunResult = {
  id: RunId.make("cron-2026-11-14T13"),
  trigger: "cron",
  startedAt: "2026-11-14T13:00:00.000Z",
  finishedAt: "2026-11-14T13:01:12.000Z",
  outcome: "complete",
  reportsAdded: 0,
  newVersions: 0,
  reportsChecked: 147,
  notStored: [],
  other: [],
  error: null,
}
const PARSE_RUN: ParseRunResult = {
  id: RunId.make("cron-2026-11-14"),
  trigger: "cron",
  startedAt: "2026-11-14T14:00:00.000Z",
  finishedAt: "2026-11-14T14:01:00.000Z",
  outcome: "complete",
  monthsParsed: 0,
  parseFailures: [],
  error: null,
}

const SNAPSHOT: ProfileSnapshotResult = {
  id: RunId.make("cron-2026-11-13"),
  trigger: "cron",
  startedAt: "2026-11-13T18:05:00.000Z",
  finishedAt: "2026-11-13T18:22:30.000Z",
  outcome: "complete",
  companies: 950,
  changed: 12,
  unchanged: 938,
  failures: [],
  kept: [],
  error: null,
}

const view = <Run>(result: Run, inProgress = false) => ({
  result,
  inProgress,
  workflowStatus: null,
})

const ended = <
  Run extends ArchiveRunResult | ParseRunResult | ProfileSnapshotResult,
>(
  result: Run
): LastRuns<Run> => ({ last: view(result), lastFinished: view(result) })

// `rerun` is in progress after `finished`.
const rerunning = <
  Run extends ArchiveRunResult | ParseRunResult | ProfileSnapshotResult,
>(
  finished: Run
): LastRuns<Run> => ({
  last: view(
    { ...finished, finishedAt: null, outcome: "running" as const },
    true
  ) as RunView<Run>,
  lastFinished: view(finished),
})

const PARTIAL_SNAPSHOT: ProfileSnapshotResult = {
  ...SNAPSHOT,
  outcome: "partial",
  kept: [{ code: StockCode.make("EMAS"), lists: ["directors"] }],
}

const kind = (
  runs = ended(PARSE_RUN),
  states: ReadonlyArray<ParseCoverageState> = ["parsed"],
  missing: ReadonlyArray<AbsentReport> = []
): ArchiveFacts["kinds"]["above-5"] => ({
  runs,
  cells: [null, ...states.map((state) => ({ state })), ...missing],
})

// A missing report, due at 20:00 WIB on `due`.
const missing = (date: string, due: string, late = false): AbsentReport => ({
  date,
  state: "missing",
  deadline: `${due}T13:00:00.000Z`,
  late,
})

const CURRENT: ArchiveFacts = {
  archiveRuns: ended(ARCHIVE_RUN),
  kinds: {
    "above-5": kind(),
    "above-1": kind(),
    "investor-type": kind(),
    "investor-classification": kind(),
  },
  profileSnapshots: ended(SNAPSHOT),
  lastSectorRun: {
    run: { _tag: "Replaced", rows: 957, skipped: ["AADI"] },
    ranAt: "2026-11-14T15:00:00.000Z",
  },
  reports: 4,
  now: DateTime.makeUnsafe("2026-11-14T15:10:00.000Z"),
  runsSchedule: false,
}

const status = (facts: Partial<ArchiveFacts>) =>
  archiveStatus({ ...CURRENT, ...facts })

const withKind = (
  name: keyof ArchiveFacts["kinds"],
  facts: ArchiveFacts["kinds"]["above-5"]
): Partial<ArchiveFacts> => ({ kinds: { ...CURRENT.kinds, [name]: facts } })

const FAILED_ARCHIVE: ArchiveRunResult = {
  ...ARCHIVE_RUN,
  outcome: "failed",
  error: "www.idx.id answered 403",
}
const PARTIAL_PARSE: ParseRunResult = {
  ...PARSE_RUN,
  outcome: "partial",
  parseFailures: [{ date: "2026-10-30", message: "No sheet" }],
}
const OTHER = {
  sourceUrl: "https://www.idx.co.id/Media/b.xlsx",
  description: "Laporan Lainnya",
}

describe("the archive status", () => {
  it.effect(
    "is Current when each held report is parsed and no run failed",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* status({}), {
          state: "current",
          attention: [],
          waiting: { inProgress: [], toParse: [] },
          schedule: null,
        })
      })
  )

  it.effect("judges no job that has never run", () =>
    Effect.gen(function* () {
      const none = { last: undefined, lastFinished: undefined }
      const { state } = yield* status({
        archiveRuns: none,
        ...withKind("above-1", kind(none)),
        profileSnapshots: none,
        lastSectorRun: null,
      })
      assert.strictEqual(state, "current")
    })
  )

  const PROBLEMS: ReadonlyArray<
    readonly [
      name: string,
      facts: Partial<ArchiveFacts>,
      attention: ReadonlyArray<unknown>,
    ]
  > = [
    [
      "a failed archive run",
      { archiveRuns: ended(FAILED_ARCHIVE) },
      [{ _tag: "ArchiveRun", run: FAILED_ARCHIVE, rerunning: false }],
    ],
    [
      "a partial archive run",
      {
        archiveRuns: ended({
          ...ARCHIVE_RUN,
          outcome: "partial",
          notStored: ["https://www.idx.co.id/Media/a.xlsx"],
        }),
      },
      [
        {
          _tag: "ArchiveRun",
          run: {
            ...ARCHIVE_RUN,
            outcome: "partial",
            notStored: ["https://www.idx.co.id/Media/a.xlsx"],
          },
          rerunning: false,
        },
      ],
    ],
    [
      "a failed parse run",
      withKind(
        "investor-type",
        kind(ended({ ...PARSE_RUN, outcome: "failed", error: "D1 is down" }))
      ),
      [
        {
          _tag: "ParseRun",
          kind: "investor-type",
          run: { ...PARSE_RUN, outcome: "failed", error: "D1 is down" },
          rerunning: false,
        },
      ],
    ],
    [
      "a partial parse run",
      withKind("above-1", kind(ended(PARTIAL_PARSE), ["failed"])),
      [
        {
          _tag: "ParseRun",
          kind: "above-1",
          run: PARTIAL_PARSE,
          rerunning: false,
        },
      ],
    ],
    [
      "a failed sector run",
      {
        lastSectorRun: {
          run: { _tag: "Failed", message: "IDX answered 503" },
          ranAt: "2026-11-17T15:00:00.000Z",
        },
      },
      [
        {
          _tag: "Sectors",
          run: { _tag: "Failed", message: "IDX answered 503" },
          ranAt: "2026-11-17T15:00:00.000Z",
        },
      ],
    ],
    [
      "a sector run that kept the old table",
      {
        lastSectorRun: {
          run: { _tag: "Kept", reason: "Only 12 profiles" },
          ranAt: "2026-11-17T15:00:00.000Z",
        },
      },
      [
        {
          _tag: "Sectors",
          run: { _tag: "Kept", reason: "Only 12 profiles" },
          ranAt: "2026-11-17T15:00:00.000Z",
        },
      ],
    ],
    [
      "a partial profile snapshot run",
      { profileSnapshots: ended(PARTIAL_SNAPSHOT) },
      [{ _tag: "ProfileSnapshot", run: PARTIAL_SNAPSHOT, rerunning: false }],
    ],
    [
      "a failed profile snapshot run, rerunning",
      { profileSnapshots: rerunning({ ...SNAPSHOT, outcome: "failed" }) },
      [
        {
          _tag: "ProfileSnapshot",
          run: { ...SNAPSHOT, outcome: "failed" },
          rerunning: true,
        },
      ],
    ],
    [
      "reports of an unknown kind, though their run was complete",
      { archiveRuns: ended({ ...ARCHIVE_RUN, other: [OTHER] }) },
      [
        {
          _tag: "UnknownKind",
          startedAt: ARCHIVE_RUN.startedAt,
          reports: [OTHER],
        },
      ],
    ],
  ]
  it.effect(
    "lists a kind's late reports, the newest first, as one problem",
    () =>
      Effect.gen(function* () {
        const { state, attention } = yield* status({
          kinds: {
            ...CURRENT.kinds,
            "above-5": kind(ended(PARTIAL_PARSE), undefined, [
              missing("2026-11-09", "2026-11-11", true),
              missing("2026-11-10", "2026-11-12", true),
              missing("2026-11-13", "2026-11-17"),
            ]),
            "above-1": kind(undefined, undefined, [
              missing("2026-09", "2026-10-07", true),
            ]),
          },
        })
        assert.strictEqual(state, "needs-attention")
        assert.deepStrictEqual(attention, [
          {
            _tag: "ParseRun",
            kind: "above-5",
            run: PARTIAL_PARSE,
            rerunning: false,
          },
          {
            _tag: "LateReports",
            kind: "above-5",
            reports: [
              { date: "2026-11-10", deadline: "2026-11-12T13:00:00.000Z" },
              { date: "2026-11-09", deadline: "2026-11-11T13:00:00.000Z" },
            ],
          },
          {
            _tag: "LateReports",
            kind: "above-1",
            reports: [
              { date: "2026-09", deadline: "2026-10-07T13:00:00.000Z" },
            ],
          },
        ])
      })
  )

  for (const [name, facts, attention] of PROBLEMS)
    it.effect(`needs attention for ${name}`, () =>
      Effect.gen(function* () {
        const { state, attention: listed } = yield* status(facts)
        assert.strictEqual(state, "needs-attention")
        assert.deepStrictEqual(listed, attention)
      })
    )

  it.effect("keeps a problem listed while its rerun is in progress", () =>
    Effect.gen(function* () {
      const { state, attention, waiting } = yield* status({
        archiveRuns: rerunning({ ...FAILED_ARCHIVE, other: [OTHER] }),
        ...withKind("above-1", kind(rerunning(PARTIAL_PARSE))),
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(attention, [
        {
          _tag: "ArchiveRun",
          run: { ...FAILED_ARCHIVE, other: [OTHER] },
          rerunning: true,
        },
        {
          _tag: "UnknownKind",
          startedAt: ARCHIVE_RUN.startedAt,
          reports: [OTHER],
        },
        {
          _tag: "ParseRun",
          kind: "above-1",
          run: PARTIAL_PARSE,
          rerunning: true,
        },
      ])
      assert.deepStrictEqual(waiting.inProgress, ["archive", "above-1"])
    })
  )

  it.effect("lists no problem of a run in progress after a complete one", () =>
    Effect.gen(function* () {
      const { state, waiting } = yield* status({
        archiveRuns: rerunning(ARCHIVE_RUN),
      })
      assert.strictEqual(state, "waiting")
      assert.deepStrictEqual(waiting, { inProgress: ["archive"], toParse: [] })
    })
  )

  it.effect("waits for a profile snapshot run in progress", () =>
    Effect.gen(function* () {
      const { state, attention, waiting } = yield* status({
        profileSnapshots: rerunning(SNAPSHOT),
      })
      assert.strictEqual(state, "waiting")
      assert.deepStrictEqual(attention, [])
      assert.deepStrictEqual(waiting.inProgress, ["profile-snapshot"])
    })
  )

  it.effect(
    "waits for stale and not parsed dates, not for failed or missing ones",
    () =>
      Effect.gen(function* () {
        const { state, waiting } = yield* status({
          kinds: {
            ...CURRENT.kinds,
            "above-5": kind(
              undefined,
              ["parsed", "stale", "not-parsed"],
              [missing("2026-11-12", "2026-11-16")]
            ),
            "above-1": kind(
              undefined,
              ["failed"],
              [missing("2026-09", "2026-10-07")]
            ),
            "investor-type": kind(undefined, ["stale"]),
          },
        })
        assert.strictEqual(state, "waiting")
        assert.deepStrictEqual(waiting, {
          inProgress: [],
          toParse: [
            { kind: "above-5", dates: 2 },
            { kind: "investor-type", dates: 1 },
          ],
        })
      })
  )

  it.effect("needs attention before it waits, and says both", () =>
    Effect.gen(function* () {
      const { state, waiting } = yield* status({
        archiveRuns: ended(FAILED_ARCHIVE),
        ...withKind("above-5", kind(undefined, ["not-parsed"])),
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(waiting.toParse, [{ kind: "above-5", dates: 1 }])
    })
  )

  it.effect("is Nothing archived with no report, and lists why", () =>
    Effect.gen(function* () {
      const empty = yield* status({
        archiveRuns: ended(FAILED_ARCHIVE),
        reports: 0,
      })
      assert.strictEqual(empty.state, "nothing-archived")
      assert.lengthOf(empty.attention, 1)
      const running = yield* status({
        archiveRuns: rerunning(ARCHIVE_RUN),
        reports: 0,
      })
      assert.strictEqual(running.state, "nothing-archived")
      assert.deepStrictEqual(running.waiting.inProgress, ["archive"])
    })
  )
})

describe("the schedule", () => {
  // A day on, the evening's crons passed by more than 15 minutes.
  const LATER = DateTime.makeUnsafe("2026-11-15T15:30:00.000Z")
  const times = (hour: string) => ({
    at: `2026-11-15T${hour}:00:00.000Z`,
    next: `2026-11-16T${hour}:00:00.000Z`,
  })
  const ARCHIVE_MISSED: Attention = {
    _tag: "MissedRun",
    job: "archive",
    at: "2026-11-15T13:00:00.000Z",
    next: "2026-11-16T06:00:00.000Z",
  }

  const jobsMissed = (attention: ReadonlyArray<Attention>) =>
    attention.flatMap((each) => (each._tag === "MissedRun" ? [each.job] : []))

  it.effect("missed a run of each job a cron should have started", () =>
    Effect.gen(function* () {
      const { state, attention } = yield* status({
        now: LATER,
        runsSchedule: true,
      })
      assert.strictEqual(state, "needs-attention")
      assert.deepStrictEqual(attention, [
        ARCHIVE_MISSED,
        { _tag: "MissedRun", job: "above-5", ...times("14") },
        { _tag: "MissedRun", job: "above-1", ...times("14") },
        { _tag: "MissedRun", job: "investor-type", ...times("14") },
        { _tag: "MissedRun", job: "investor-classification", ...times("14") },
        { _tag: "MissedRun", job: "sectors", ...times("15") },
      ])
    })
  )

  it.effect("missed the week's profile snapshot run", () =>
    Effect.gen(function* () {
      const judged = (now: string) =>
        status({
          now: DateTime.makeUnsafe(now),
          runsSchedule: true,
        }).pipe(Effect.map(({ attention }) => attention))
      // Saturday 01:20 WIB, a week after the last run's start.
      assert.notInclude(
        jobsMissed(yield* judged("2026-11-20T18:19:59.999Z")),
        "profile-snapshot"
      )
      assert.deepInclude(yield* judged("2026-11-20T18:20:00.000Z"), {
        _tag: "MissedRun",
        job: "profile-snapshot",
        at: "2026-11-20T18:05:00.000Z",
        next: "2026-11-27T18:05:00.000Z",
      })
    })
  )

  it.effect("missed no run on a stage that runs none, and gives none", () =>
    Effect.gen(function* () {
      const { state, attention, schedule } = yield* status({
        now: LATER,
        archiveRuns: { last: undefined, lastFinished: undefined },
        lastSectorRun: null,
      })
      assert.strictEqual(state, "current")
      assert.deepStrictEqual(attention, [])
      assert.isNull(schedule)
    })
  )

  it.effect("is Current with every run started, and gives the next parse", () =>
    Effect.gen(function* () {
      const { state, schedule } = yield* status({ runsSchedule: true })
      assert.strictEqual(state, "current")
      assert.deepStrictEqual(schedule, {
        nextParseRun: "2026-11-15T14:00:00.000Z",
      })
    })
  )

  it.effect("judges each job by its own runs, an admin's among them", () =>
    Effect.gen(function* () {
      const since = {
        ...PARSE_RUN,
        id: RunId.make("admin-1"),
        trigger: "admin" as const,
        startedAt: "2026-11-15T15:00:00.000Z",
        finishedAt: "2026-11-15T15:01:00.000Z",
      }
      const { attention } = yield* status({
        now: LATER,
        runsSchedule: true,
        ...withKind("above-1", kind(ended(since))),
        lastSectorRun: {
          run: { _tag: "Replaced", rows: 957, skipped: [] },
          ranAt: "2026-11-15T15:00:00.000Z",
        },
      })
      assert.deepStrictEqual(jobsMissed(attention), [
        "archive",
        "above-5",
        "investor-type",
        "investor-classification",
      ])
    })
  )

  it.effect("judges a run in progress at its cron time not missed", () =>
    Effect.gen(function* () {
      const held = rerunning({
        ...ARCHIVE_RUN,
        startedAt: "2026-11-15T12:59:00.000Z",
      })
      const { attention } = yield* status({
        now: LATER,
        runsSchedule: true,
        archiveRuns: held,
      })
      assert.notInclude(jobsMissed(attention), "archive")
    })
  )

  it.effect("lists a job's missed run beside its last run's problem", () =>
    Effect.gen(function* () {
      const { attention } = yield* status({
        now: LATER,
        runsSchedule: true,
        archiveRuns: ended(FAILED_ARCHIVE),
      })
      assert.deepStrictEqual(attention.slice(0, 2), [
        { _tag: "ArchiveRun", run: FAILED_ARCHIVE, rerunning: false },
        ARCHIVE_MISSED,
      ])
    })
  )

  it.effect("says no missed run right after a run that died unrecorded", () =>
    Effect.gen(function* () {
      const died = {
        ...ARCHIVE_RUN,
        startedAt: "2026-11-15T06:00:02.000Z",
        finishedAt: null,
        outcome: "failed" as const,
        error: "The archive run's Workflow errored.",
      }
      const { attention } = yield* status({
        now: LATER,
        runsSchedule: true,
        archiveRuns: ended(died),
      })
      assert.deepStrictEqual(attention[0], {
        _tag: "ArchiveRun",
        run: died,
        rerunning: false,
      })
      assert.notInclude(jobsMissed(attention), "archive")
    })
  )
})
