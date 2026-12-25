import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { MAX_OTHERS_SIGNED } from "@/domain/not-adding-up"
import { checked, type Report } from "@/server/ownership-changes/answer"

const DAY = WibDate.make("2026-11-24")

// A holder's report of `before` and `after` shares, and its transactions
// of `kind` and `shares`, undated.
const reportOf = (
  before: number,
  after: number,
  transactions: ReadonlyArray<
    readonly [Report["transactions"][number]["kind"], number | null]
  >
): Report => ({
  holder: "PT Contoh",
  stock_code: null,
  is_director_or_commissioner: null,
  shares_before: before,
  shares_after: after,
  voting_pct_before: null,
  voting_pct_after: null,
  transactions: transactions.map(([kind, shares]) => ({
    kind,
    ownership: null,
    shares,
    price_rp: null,
    date: null,
    purpose: null,
  })),
})

const addsUp = (report: Report) =>
  Effect.map(checked([report], DAY), ([row]) => row?.addsUp)

describe("an answer's shares adding up", () => {
  it.effect("takes each other transaction in its own direction", () =>
    Effect.gen(function* () {
      // 100 in and 50 out.
      assert.isTrue(
        yield* addsUp(
          reportOf(100, 150, [
            ["other", 100],
            ["other", 50],
          ])
        )
      )
      // 200 out and 30 in, beside 70 bought.
      assert.isTrue(
        yield* addsUp(
          reportOf(100, 0, [
            ["buy", 70],
            ["other", 200],
            ["other", 30],
          ])
        )
      )
    })
  )

  it.effect("doesn't add up when no direction of the others does", () =>
    Effect.gen(function* () {
      assert.isFalse(
        yield* addsUp(
          reportOf(100, 150, [
            ["other", 100],
            ["other", 30],
          ])
        )
      )
      assert.isFalse(yield* addsUp(reportOf(100, 150, [["other", 40]])))
    })
  )

  it.effect(
    "takes more other transactions than it tries the directions of as adding up",
    () =>
      Effect.gen(function* () {
        const others = (count: number) =>
          Array.from({ length: count }, () => ["other", 2] as const)
        // Odd sums of 2s never make 1.
        assert.isFalse(yield* addsUp(reportOf(0, 1, others(MAX_OTHERS_SIGNED))))
        assert.isTrue(
          yield* addsUp(reportOf(0, 1, others(MAX_OTHERS_SIGNED + 1)))
        )
      })
  )

  it.effect(
    "checks a report of no transactions: its shares before are those after, Codex's probe",
    () =>
      Effect.gen(function* () {
        assert.isFalse(yield* addsUp(reportOf(100, 150, [])))
        // Calibration: unchanged, or within the half share of slack.
        assert.isTrue(yield* addsUp(reportOf(100, 100, [])))
        assert.isTrue(yield* addsUp(reportOf(100, 100.5, [])))
        assert.isFalse(yield* addsUp(reportOf(100, 101, [])))
      })
  )

  it.effect("takes unstated shares before or after as adding up", () =>
    Effect.gen(function* () {
      const none = reportOf(100, 150, [])
      assert.isTrue(yield* addsUp({ ...none, shares_before: null }))
      assert.isTrue(yield* addsUp({ ...none, shares_after: null }))
    })
  )

  it.effect("takes a transaction of unstated shares as adding up", () =>
    Effect.gen(function* () {
      // A buy of 50 would make it.
      assert.isTrue(yield* addsUp(reportOf(100, 150, [["buy", null]])))
      assert.isTrue(
        yield* addsUp(
          reportOf(100, 150, [
            ["sell", 30],
            ["other", null],
          ])
        )
      )
    })
  )

  it.effect("still checks the dates of a transaction of unstated shares", () =>
    Effect.gen(function* () {
      const [transaction] = reportOf(100, 150, [["buy", null]]).transactions
      assert.isFalse(
        yield* addsUp({
          ...reportOf(100, 150, []),
          transactions: [{ ...transaction!, date: "2026-11-25" }],
        })
      )
    })
  )
})
