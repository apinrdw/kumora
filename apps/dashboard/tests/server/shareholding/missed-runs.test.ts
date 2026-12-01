// Missed runs (GLOSSARY.md), judged from a job's last run. The status's own
// judging of each job is ./archive-status.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { type LastRun, missedRun } from "@/server/shareholding/missed-runs"
import { ARCHIVE_CRON, PARSE_CRON } from "@/server/shareholding/schedule"

const missed = (cron: string, last: LastRun | null, now: string) =>
  missedRun(cron, last, new Date(now))

const run = (startedAt: string, finishedAt: string | null): LastRun => ({
  startedAt,
  finishedAt,
  inProgress: false,
})

const inProgress = (startedAt: string): LastRun => ({
  startedAt,
  finishedAt: null,
  inProgress: true,
})

// 13:00 WIB's run, the one before 20:00 WIB's on 14 November.
const BEFORE = run("2026-11-14T06:00:02.000Z", "2026-11-14T06:01:00.000Z")
const EVENING = {
  at: "2026-11-14T13:00:00.000Z",
  next: "2026-11-15T06:00:00.000Z",
}

describe("a missed run", () => {
  it.effect("is of a cron time passed by 15 minutes, with none since", () =>
    Effect.gen(function* () {
      assert.isNull(
        yield* missed(ARCHIVE_CRON, BEFORE, "2026-11-14T13:14:59.999Z")
      )
      assert.deepStrictEqual(
        yield* missed(ARCHIVE_CRON, BEFORE, "2026-11-14T13:15:00.000Z"),
        EVENING
      )
    })
  )

  it.effect("stays missed until a later cron time's own grace has passed", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* missed(ARCHIVE_CRON, BEFORE, "2026-11-15T06:14:00.000Z"),
        { ...EVENING, next: "2026-11-15T13:00:00.000Z" }
      )
      assert.deepStrictEqual(
        yield* missed(ARCHIVE_CRON, BEFORE, "2026-11-15T06:15:00.000Z"),
        {
          at: "2026-11-15T06:00:00.000Z",
          next: "2026-11-15T13:00:00.000Z",
        }
      )
    })
  )

  it.effect("is judged across midnight UTC", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* missed(ARCHIVE_CRON, BEFORE, "2026-11-15T00:05:00.000Z"),
        EVENING
      )
    })
  )

  it.effect("is cleared by a run started since, of any outcome", () =>
    Effect.gen(function* () {
      for (const since of [
        run("2026-11-14T13:00:00.000Z", "2026-11-14T13:01:00.000Z"),
        // Run now, two hours later, and still running.
        inProgress("2026-11-14T15:00:00.000Z"),
      ])
        assert.isNull(
          yield* missed(ARCHIVE_CRON, since, "2026-11-14T16:00:00.000Z")
        )
    })
  )

  it.effect("is not a start skipped for a run in progress", () =>
    Effect.gen(function* () {
      for (const held of [
        run("2026-11-14T12:59:00.000Z", "2026-11-14T13:00:30.000Z"),
        inProgress("2026-11-14T12:59:00.000Z"),
        // In progress over later cron times too.
        inProgress("2026-11-13T12:59:00.000Z"),
      ])
        assert.isNull(
          yield* missed(ARCHIVE_CRON, held, "2026-11-14T16:00:00.000Z")
        )
      assert.deepStrictEqual(
        yield* missed(
          ARCHIVE_CRON,
          run("2026-11-14T12:58:00.000Z", "2026-11-14T13:00:00.000Z"),
          "2026-11-14T16:00:00.000Z"
        ),
        EVENING
      )
    })
  )

  it.effect(
    "is not the first start after a run that died unrecorded, but is each later one",
    () =>
      Effect.gen(function* () {
        const died = run("2026-11-14T06:00:02.000Z", null)
        assert.isNull(
          yield* missed(ARCHIVE_CRON, died, "2026-11-15T06:14:00.000Z")
        )
        assert.deepStrictEqual(
          yield* missed(ARCHIVE_CRON, died, "2026-11-15T06:15:00.000Z"),
          {
            at: "2026-11-15T06:00:00.000Z",
            next: "2026-11-15T13:00:00.000Z",
          }
        )
        assert.deepStrictEqual(
          yield* missed(
            PARSE_CRON,
            run("2026-11-13T14:00:01.000Z", null),
            "2026-11-15T14:15:00.000Z"
          ),
          {
            at: "2026-11-15T14:00:00.000Z",
            next: "2026-11-16T14:00:00.000Z",
          }
        )
      })
  )

  it.effect("is of a job that has never run too, on its own cron", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* missed(PARSE_CRON, null, "2026-11-14T14:20:00.000Z"),
        {
          at: "2026-11-14T14:00:00.000Z",
          next: "2026-11-15T14:00:00.000Z",
        }
      )
    })
  )
})
