// The Archive status (GLOSSARY.md), judged from what the page read. The
// page's own reads of it are ../admin/shareholding.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { RunId } from "@/server/archive/run"
import type { RunView } from "@/server/archive/run-view"
import type { LastRuns } from "@/server/archive/runs"
import type { ParseCoverageCell } from "@/server/holdings/parse-coverage"
import type { ParseRunResult } from "@/server/holdings/parse-run-result"
import {
  type ArchiveFacts,
  archiveStatus,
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

const view = <Run>(result: Run, inProgress = false) => ({
  result,
  inProgress,
  workflowStatus: null,
})

const ended = <Run extends ArchiveRunResult | ParseRunResult>(
  result: Run
): LastRuns<Run> => ({ last: view(result), lastFinished: view(result) })

// `rerun` is in progress after `finished`.
const rerunning = <Run extends ArchiveRunResult | ParseRunResult>(
  finished: Run
): LastRuns<Run> => ({
  last: view(
    { ...finished, finishedAt: null, outcome: "running" as const },
    true
  ) as RunView<Run>,
  lastFinished: view(finished),
})

const kind = (
  runs = ended(PARSE_RUN),
  states: ReadonlyArray<ParseCoverageCell["state"]> = ["parsed"]
): ArchiveFacts["kinds"]["above-5"] => ({
  runs,
  cells: [null, ...states.map((state) => ({ state }))],
})

const CURRENT: ArchiveFacts = {
  archiveRuns: ended(ARCHIVE_RUN),
  kinds: {
    "above-5": kind(),
    "above-1": kind(),
    "investor-type": kind(),
    "investor-classification": kind(),
  },
  lastSectorRun: {
    run: { _tag: "Replaced", rows: 957, skipped: ["AADI"] },
    ranAt: "2026-11-14T15:00:00.000Z",
  },
  reports: 4,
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
        })
      })
  )

  it.effect("judges no job that has never run", () =>
    Effect.gen(function* () {
      const none = { last: undefined, lastFinished: undefined }
      const { state } = yield* status({
        archiveRuns: none,
        ...withKind("above-1", kind(none)),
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

  it.effect(
    "waits for stale and not parsed dates, not for failed or missing ones",
    () =>
      Effect.gen(function* () {
        const { state, waiting } = yield* status({
          kinds: {
            ...CURRENT.kinds,
            "above-5": kind(undefined, [
              "parsed",
              "stale",
              "not-parsed",
              "missing",
            ]),
            "above-1": kind(undefined, ["failed", "missing"]),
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
