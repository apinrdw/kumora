import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import {
  nextProfileSnapshotRun,
  PROFILE_SNAPSHOT_EVERY,
} from "@/server/profile-snapshots/schedule"

describe("the next scheduled profile snapshot run", () => {
  // 18:05 UTC on a Friday is Saturday 01:05 WIB.
  for (const [now, next] of [
    ["2026-12-01T10:00:00.000Z", "2026-12-04T18:05:00.000Z"],
    ["2026-12-04T18:04:59.999Z", "2026-12-04T18:05:00.000Z"],
    ["2026-12-04T18:05:00.000Z", "2026-12-11T18:05:00.000Z"],
    ["2026-12-05T10:00:00.000Z", "2026-12-11T18:05:00.000Z"],
    ["2026-12-30T10:00:00.000Z", "2027-01-01T18:05:00.000Z"],
  ] as const)
    it.effect(`after ${now} is ${next}`, () =>
      Effect.gen(function* () {
        const run = yield* nextProfileSnapshotRun(new Date(now))
        assert.strictEqual(run.toISOString(), next)
      })
    )

  it("is worded in WIB", () => {
    assert.strictEqual(PROFILE_SNAPSHOT_EVERY, "every Saturday at 01:05 WIB")
  })
})
