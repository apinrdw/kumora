import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  nextScheduledRun,
  scheduledLeftToday,
} from "@/server/shareholding/schedule"

const next = (iso: string) =>
  Effect.map(nextScheduledRun(new Date(iso)), (date) => date.toISOString())

describe("the next scheduled archive run", () => {
  it.effect("is 13:00 WIB the same day before 13:00 WIB", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* next("2026-11-14T02:00:00.000Z"),
        "2026-11-14T06:00:00.000Z"
      )
    })
  )

  it.effect("is 20:00 WIB once 13:00 WIB has passed", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* next("2026-11-14T06:00:00.000Z"),
        "2026-11-14T13:00:00.000Z"
      )
    })
  )

  it.effect("is 13:00 WIB the next day once 20:00 WIB has passed", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* next("2026-11-14T16:59:00.000Z"),
        "2026-11-15T06:00:00.000Z"
      )
    })
  )
})

describe("the runs left today", () => {
  const left = (iso: string) => scheduledLeftToday(new Date(iso))
  const PARSE = { job: "parse", at: "2026-11-14T14:00:00.000Z" }
  const EVENING = { job: "archive", at: "2026-11-14T13:00:00.000Z" }
  // Saturday's, at 01:05 WIB.
  const SNAPSHOT = { job: "profile-snapshot", at: "2026-11-13T18:05:00.000Z" }
  const MIDDAY = { job: "archive", at: "2026-11-14T06:00:00.000Z" }

  it.effect("are the WIB day's, the latest first", () =>
    Effect.gen(function* () {
      // 00:00 WIB, the day before in UTC.
      assert.deepStrictEqual(yield* left("2026-11-13T17:00:00.000Z"), [
        PARSE,
        EVENING,
        MIDDAY,
        SNAPSHOT,
      ])
      assert.deepStrictEqual(yield* left("2026-11-14T06:00:00.000Z"), [
        PARSE,
        EVENING,
      ])
    })
  )

  it.effect(
    "are the profile snapshot run's too, on a Saturday before 01:05 WIB",
    () =>
      Effect.gen(function* () {
        assert.deepInclude(yield* left("2026-11-13T18:04:59.999Z"), SNAPSHOT)
        assert.lengthOf(yield* left("2026-11-13T18:05:00.000Z"), 3)
        // A Friday's.
        assert.lengthOf(yield* left("2026-11-12T17:00:00.000Z"), 3)
      })
  )

  it.effect("are none once 21:00 WIB has come", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* left("2026-11-14T14:00:00.000Z"), [])
    })
  )
})
