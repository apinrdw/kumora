import { afterEach, assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { vi } from "vitest"

import { timesWib } from "@/server/archive/schedule"
import { RECONCILE_CRON } from "@/server/broker-totals/schedule"
import {
  DISCLOSURE_CRON,
  nextDisclosureRun,
} from "@/server/disclosures/schedule"
import { INFERRED_BROKER_CRON } from "@/server/inferred-brokers/schedule"
import {
  KSEI_CRON,
  KSEI_PARSE_CRON,
  nextKseiParseRun,
  nextKseiRun,
} from "@/server/ksei/schedule"
import { PROFILE_SNAPSHOT_CRON } from "@/server/profile-snapshots/schedule"
import { SECTOR_CRON } from "@/server/sectors/schedule"
import { SPECIAL_BOARD_CRON } from "@/server/special-board/schedule"
import { CORPORATE_ACTION_CHECK_CRON } from "@/server/corporate-actions/schedule"
import { LOGO_CRON } from "@/server/logos/schedule"
import { OWNERSHIP_CHANGE_CATCH_UP_CRON } from "@/server/ownership-changes/schedule"
import {
  ARCHIVE_CRON,
  nextParseRun,
  nextScheduledRun,
  PARSE_CRON,
} from "@/server/shareholding/schedule"

// Each archive's cron handler, which a firing starts a run through.
const runKseiCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
const runKseiParseCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
const runArchiveCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
const runParseCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
const runSectorCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
vi.mock("@/server/sectors/cron", () => ({ runSectorCron }))
const runSpecialBoardCron = vi.fn<(scheduledTime: number) => Promise<void>>(
  () => Effect.runPromise(Effect.void)
)
vi.mock("@/server/special-board/cron", () => ({ runSpecialBoardCron }))
const runCorporateActionCheckCron = vi.fn<() => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
vi.mock("@/server/corporate-actions/cron", () => ({
  runCorporateActionCheckCron,
}))
const runLogoCron = vi.fn<() => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
vi.mock("@/server/logos/cron", () => ({ runLogoCron }))
const runDisclosureCron = vi.fn<(scheduledTime: number) => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
vi.mock("@/server/disclosures/cron", () => ({ runDisclosureCron }))
const runProfileSnapshotCron = vi.fn<(scheduledTime: number) => Promise<void>>(
  () => Effect.runPromise(Effect.void)
)
vi.mock("@/server/profile-snapshots/cron", () => ({ runProfileSnapshotCron }))
const runOwnershipChangeCatchUpCron = vi.fn<
  (scheduledTime: number) => Promise<void>
>(() => Effect.runPromise(Effect.void))
vi.mock("@/server/ownership-changes/cron", () => ({
  runOwnershipChangeCatchUpCron,
}))
const runReconcileCron = vi.fn<() => Promise<void>>(() =>
  Effect.runPromise(Effect.void)
)
vi.mock("@/server/ksei/cron", () => ({ runKseiCron, runKseiParseCron }))
vi.mock("@/server/shareholding/cron", () => ({ runArchiveCron, runParseCron }))
vi.mock("@/server/broker-totals/cron", () => ({ runReconcileCron }))
const runInferredBrokerCron = vi.fn<(scheduledTime: number) => Promise<void>>(
  () => Effect.runPromise(Effect.void)
)
vi.mock("@/server/inferred-brokers/cron", () => ({ runInferredBrokerCron }))

const { runCron } = await import("@/server/crons")
const { runsSourceCrons, stageCrons } = await import("@/server/stage-crons")

const scheduledTime = Date.parse("2026-11-14T03:00:00Z")

afterEach(() => {
  vi.clearAllMocks()
})

describe("a cron firing", () => {
  it.effect("starts a KSEI archive run, and no other, on the KSEI cron", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => runCron(KSEI_CRON, scheduledTime))

      assert.deepStrictEqual(runKseiCron.mock.calls, [[scheduledTime]])
      assert.strictEqual(runKseiParseCron.mock.calls.length, 0)
      assert.strictEqual(runArchiveCron.mock.calls.length, 0)
    })
  )

  it.effect(
    "starts a KSEI parse run, and no other, on the KSEI parse cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(KSEI_PARSE_CRON, scheduledTime))

        assert.deepStrictEqual(runKseiParseCron.mock.calls, [[scheduledTime]])
        assert.strictEqual(runKseiCron.mock.calls.length, 0)
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
      })
  )

  it.effect("fires the KSEI parse cron an hour after the KSEI archive's", () =>
    Effect.gen(function* () {
      for (const now of [
        "2026-11-14T02:30:00Z",
        "2026-11-14T03:30:00Z",
        "2026-11-14T23:59:00Z",
      ]) {
        const archive = yield* nextKseiRun(new Date(now))
        const parse = yield* nextKseiParseRun(archive)
        assert.strictEqual(parse.getTime() - archive.getTime(), 60 * 60 * 1000)
      }
    })
  )

  it.effect(
    "starts a shareholding archive run, and no KSEI one, on the IDX cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(ARCHIVE_CRON, scheduledTime))

        assert.deepStrictEqual(runArchiveCron.mock.calls, [[scheduledTime]])
        assert.strictEqual(runParseCron.mock.calls.length, 0)
        assert.strictEqual(runKseiCron.mock.calls.length, 0)
        assert.strictEqual(runKseiParseCron.mock.calls.length, 0)
      })
  )

  it.effect(
    "starts the shareholding parse runs, and no archive run, on the parse cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(PARSE_CRON, scheduledTime))

        assert.deepStrictEqual(runParseCron.mock.calls, [[scheduledTime]])
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runKseiCron.mock.calls.length, 0)
        assert.strictEqual(runKseiParseCron.mock.calls.length, 0)
      })
  )

  it.effect(
    "starts the ownership-change catch-up, and no parse runs, on the catch-up cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          runCron(OWNERSHIP_CHANGE_CATCH_UP_CRON, scheduledTime)
        )

        assert.deepStrictEqual(runOwnershipChangeCatchUpCron.mock.calls, [
          [scheduledTime],
        ])
        assert.strictEqual(runParseCron.mock.calls.length, 0)
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runDisclosureCron.mock.calls.length, 0)
      })
  )

  it.effect(
    "starts the broker totals reconcile, and no archive or parse run, on the reconcile cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(RECONCILE_CRON, scheduledTime))

        assert.strictEqual(runReconcileCron.mock.calls.length, 1)
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runParseCron.mock.calls.length, 0)
        assert.strictEqual(runKseiCron.mock.calls.length, 0)
        assert.strictEqual(runKseiParseCron.mock.calls.length, 0)
      })
  )

  it.effect(
    "sets the reconcile and inferred broker crons on every stage, the archive, parse, catch-up, sector, logo, board, disclosure, profile snapshot and corporate-action check crons on Production only",
    () =>
      Effect.gen(function* () {
        assert.isTrue(yield* runsSourceCrons("production"))
        for (const kind of ["staging", "preview", "dev", "test"] as const)
          assert.isFalse(yield* runsSourceCrons(kind))
        assert.deepStrictEqual(stageCrons(false), [
          RECONCILE_CRON,
          INFERRED_BROKER_CRON,
        ])
        assert.sameMembers(stageCrons(true), [
          RECONCILE_CRON,
          INFERRED_BROKER_CRON,
          ARCHIVE_CRON,
          KSEI_CRON,
          KSEI_PARSE_CRON,
          PARSE_CRON,
          OWNERSHIP_CHANGE_CATCH_UP_CRON,
          SECTOR_CRON,
          LOGO_CRON,
          SPECIAL_BOARD_CRON,
          DISCLOSURE_CRON,
          PROFILE_SNAPSHOT_CRON,
          CORPORATE_ACTION_CHECK_CRON,
        ])
      })
  )

  it.effect(
    "starts the corporate-action check, and no other run, on its cron at 00:00 WIB, an hour after the board cron's IDX read",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          runCron(CORPORATE_ACTION_CHECK_CRON, scheduledTime)
        )

        assert.strictEqual(runCorporateActionCheckCron.mock.calls.length, 1)
        assert.strictEqual(runSpecialBoardCron.mock.calls.length, 0)
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(
          yield* timesWib(CORPORATE_ACTION_CHECK_CRON),
          "00:00 WIB"
        )
      })
  )

  it.effect("starts the inferred broker run, and no other, on its cron", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => runCron(INFERRED_BROKER_CRON, scheduledTime))

      assert.deepStrictEqual(runInferredBrokerCron.mock.calls, [
        [scheduledTime],
      ])
      assert.strictEqual(runReconcileCron.mock.calls.length, 0)
      assert.strictEqual(runArchiveCron.mock.calls.length, 0)
    })
  )

  it.effect("fires the reconcile cron at 18:00 WIB, after the seal", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* timesWib(RECONCILE_CRON), "18:00 WIB")
    })
  )

  it.effect("fires the parse cron an hour after the evening archive run", () =>
    Effect.gen(function* () {
      // 20:00 WIB, the evening archive run.
      const archive = yield* nextScheduledRun(new Date("2026-11-14T12:30:00Z"))
      assert.strictEqual(archive.toISOString(), "2026-11-14T13:00:00.000Z")
      const parse = yield* nextParseRun(archive)
      assert.strictEqual(parse.getTime() - archive.getTime(), 60 * 60 * 1000)
    })
  )

  it.effect(
    "starts the sector run, and no archive run, on the sector cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(SECTOR_CRON, scheduledTime))

        assert.deepStrictEqual(runSectorCron.mock.calls, [[scheduledTime]])
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runParseCron.mock.calls.length, 0)
        assert.strictEqual(runKseiCron.mock.calls.length, 0)
      })
  )

  it.effect("starts the logo sync, and no run, on the logo cron", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => runCron(LOGO_CRON, scheduledTime))

      assert.strictEqual(runLogoCron.mock.calls.length, 1)
      assert.strictEqual(runArchiveCron.mock.calls.length, 0)
      assert.strictEqual(runParseCron.mock.calls.length, 0)
      assert.strictEqual(runKseiCron.mock.calls.length, 0)
      assert.strictEqual(runKseiParseCron.mock.calls.length, 0)
    })
  )

  it.effect(
    "starts the board run, and no sector run, on the board cron at 23:00 WIB",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(SPECIAL_BOARD_CRON, scheduledTime))

        assert.deepStrictEqual(runSpecialBoardCron.mock.calls, [
          [scheduledTime],
        ])
        assert.strictEqual(runSectorCron.mock.calls.length, 0)
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(yield* timesWib(SPECIAL_BOARD_CRON), "23:00 WIB")
      })
  )

  it.effect(
    "starts a disclosure run, and no other, on the disclosure cron",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() => runCron(DISCLOSURE_CRON, scheduledTime))

        assert.deepStrictEqual(runDisclosureCron.mock.calls, [[scheduledTime]])
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runSpecialBoardCron.mock.calls.length, 0)
      })
  )

  it.effect(
    "starts a profile snapshot run, and no other, on its weekly cron, off the disclosure cron's quarters",
    () =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          runCron(PROFILE_SNAPSHOT_CRON, scheduledTime)
        )

        assert.deepStrictEqual(runProfileSnapshotCron.mock.calls, [
          [scheduledTime],
        ])
        assert.strictEqual(runArchiveCron.mock.calls.length, 0)
        assert.strictEqual(runSectorCron.mock.calls.length, 0)
        assert.strictEqual(runDisclosureCron.mock.calls.length, 0)
        assert.strictEqual(PROFILE_SNAPSHOT_CRON, "5 18 * * 6")
        // No other daily or weekly cron fires in its hour.
        for (const cron of stageCrons(true))
          if (cron !== PROFILE_SNAPSHOT_CRON)
            assert.notInclude((cron.split(" ")[1] ?? "").split(","), "18")
      })
  )

  it.effect(
    "fires the disclosure cron every 15 minutes, apart from every other cron",
    () =>
      Effect.gen(function* () {
        for (const [now, next] of [
          ["2026-11-26T03:00:00Z", "2026-11-26T03:15:00.000Z"],
          ["2026-11-26T03:14:59Z", "2026-11-26T03:15:00.000Z"],
          ["2026-11-26T23:50:00Z", "2026-11-27T00:00:00.000Z"],
        ] as const)
          assert.strictEqual(
            (yield* nextDisclosureRun(new Date(now))).toISOString(),
            next
          )
        const crons = stageCrons(true)
        assert.strictEqual(new Set(crons).size, crons.length)
      })
  )
})
