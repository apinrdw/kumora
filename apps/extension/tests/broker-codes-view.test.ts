import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCodesProtocolVersion,
  TradeNumber,
  WibDate,
  type BrokerCodesStatus,
} from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"

import {
  dayView,
  historyView,
  walkProgress,
  walkView,
} from "../src/options/broker-codes-view.ts"
import { recentClosedDays } from "../src/worker/broker-codes/hours.ts"
import type { WalkPhase } from "../src/worker/broker-codes/run-queue.ts"

const DAY = WibDate.make("2026-11-12")
const COMPLETE: BrokerCodesStatus = {
  version: BrokerCodesProtocolVersion,
  day: DAY,
  n: TradeNumber.make("1000"),
  complete: true,
  missing: [],
  missingCount: 0,
  sources: { ajaib: 990, stockbit: 10 },
  orderNumbers: { ajaib: 0, stockbit: 0, differences: 0, corrected: 0 },
  crossCheck: { state: "compared", covered: 1000, differences: 0 },
}
const at = (wib: string) => DateTime.makeUnsafe(`${wib}+07:00`)

describe("the options page's broker codes section", () => {
  it.effect("lists the last 10 closed trading days, newest first", () =>
    Effect.gen(function* () {
      // 2026-11-12 16:00, before its close: from 2026-11-11 back.
      const before = yield* recentClosedDays(at("2026-11-12T16:00:00"), 10)
      assert.strictEqual(before[0], "2026-11-11")
      assert.lengthOf(before, 10)
      assert.notInclude(before, WibDate.make("2026-11-08"))
      const after = yield* recentClosedDays(at("2026-11-12T16:35:00"), 10)
      assert.strictEqual(after[0], "2026-11-12")
    })
  )

  it.effect("shows a day's completeness, sites and cross-check", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* dayView(Option.some(COMPLETE), Option.none(), false),
        {
          held: "Complete",
          incomplete: false,
          missing: [],
          more: 0,
          sites: "Ajaib and Stockbit",
          crossCheck: "matches",
          crossCheckDiffers: false,
          orderNumbers: "",
          orderNumbersDiffer: false,
          behind: false,
        }
      )
      const partial: BrokerCodesStatus = {
        ...COMPLETE,
        complete: false,
        missing: [
          [TradeNumber.make("5"), TradeNumber.make("9")],
          [TradeNumber.make("262370"), TradeNumber.make("262370")],
        ],
        missingCount: 6,
        sources: { ajaib: 0, stockbit: 994 },
        crossCheck: { state: "none" },
      }
      assert.deepStrictEqual(
        yield* dayView(Option.some(partial), Option.none(), false),
        {
          held: "6 missing",
          incomplete: true,
          missing: ["5–9", "262,370"],
          more: 0,
          sites: "Stockbit",
          crossCheck: "no cross-check",
          crossCheckDiffers: false,
          orderNumbers: "",
          orderNumbersDiffer: false,
          behind: false,
        }
      )
      // A list cut short at MISSING_RANGES shows the day's whole count.
      assert.include(
        yield* dayView(
          Option.some({ ...partial, missingCount: 750_000 }),
          Option.none(),
          false
        ),
        { held: "750,000 missing", more: 749_994 }
      )
      const checking: BrokerCodesStatus = {
        ...COMPLETE,
        sources: { ajaib: 1000, stockbit: 0 },
        crossCheck: { state: "pending", walkedTo: TradeNumber.make("400") },
      }
      assert.include(
        yield* dayView(Option.some(checking), Option.none(), false),
        {
          sites: "Ajaib",
          crossCheck: "checking",
        }
      )
      const differs: BrokerCodesStatus = {
        ...COMPLETE,
        crossCheck: { state: "compared", covered: 1000, differences: 3 },
      }
      assert.include(
        yield* dayView(Option.some(differs), Option.none(), false),
        {
          crossCheck: "3 differences",
          crossCheckDiffers: true,
        }
      )
      assert.deepStrictEqual(
        yield* dayView(Option.none(), Option.none(), false),
        {
          held: "Unknown",
          incomplete: false,
          missing: [],
          more: 0,
          sites: "",
          crossCheck: "",
          crossCheckDiffers: false,
          orderNumbers: "",
          orderNumbersDiffer: false,
          behind: false,
        }
      )
    })
  )

  // Spec apinrdw/kumora#627, "Slice 1".
  it.effect(
    "shows the trades holding order numbers from each site, and how many differed",
    () =>
      Effect.gen(function* () {
        const counted = (orderNumbers: BrokerCodesStatus["orderNumbers"]) =>
          Effect.map(
            dayView(
              Option.some({ ...COMPLETE, orderNumbers }),
              Option.none(),
              false
            ),
            (view) => view.orderNumbers
          )
        assert.strictEqual(
          yield* counted({
            ajaib: 0,
            stockbit: 1_312,
            differences: 0,
            corrected: 0,
          }),
          "1,312 from Stockbit"
        )
        assert.strictEqual(
          yield* counted({
            ajaib: 23_005,
            stockbit: 23,
            differences: 4,
            corrected: 0,
          }),
          "23,005 from Ajaib, 23 from Stockbit, 4 differ"
        )
        assert.strictEqual(
          yield* counted({
            ajaib: 23_005,
            stockbit: 27,
            differences: 4,
            corrected: 4,
          }),
          "23,005 from Ajaib, 27 from Stockbit, 4 differ, Stockbit's kept"
        )
        assert.strictEqual(
          yield* counted({
            ajaib: 23_005,
            stockbit: 24,
            differences: 4,
            corrected: 1,
          }),
          "23,005 from Ajaib, 24 from Stockbit, 4 differ, 1 corrected"
        )
        assert.strictEqual(
          yield* counted({
            ajaib: 1_311,
            stockbit: 0,
            differences: 0,
            corrected: 0,
          }),
          "1,311 from Ajaib"
        )
        // A day holding none, as every day recorded before them.
        assert.strictEqual(
          yield* counted({
            ajaib: 0,
            stockbit: 0,
            differences: 0,
            corrected: 0,
          }),
          ""
        )
      })
  )

  // Spec apinrdw/kumora#963: a checked day had its one gap walk and stays
  // incomplete, so it reads as checked rather than waiting its turn.
  it.effect("marks an incomplete checked day as checked, with its count", () =>
    Effect.gen(function* () {
      const partial: BrokerCodesStatus = {
        ...COMPLETE,
        complete: false,
        missing: [[TradeNumber.make("5"), TradeNumber.make("9")]],
        missingCount: 5,
      }
      assert.include(
        yield* dayView(Option.some(partial), Option.none(), true),
        { held: "Checked: 5 missing", incomplete: true }
      )
      assert.include(
        yield* dayView(
          Option.some({ ...partial, missing: [], missingCount: 0 }),
          Option.none(),
          true
        ),
        { held: "Checked: incomplete", incomplete: true }
      )
      // Unchecked and complete days read as before.
      assert.include(
        yield* dayView(Option.some(partial), Option.none(), false),
        { held: "5 missing" }
      )
      assert.include(
        yield* dayView(Option.some(COMPLETE), Option.none(), true),
        { held: "Complete", incomplete: false }
      )
      assert.include(yield* dayView(Option.none(), Option.none(), true), {
        held: "Unknown",
      })
    })
  )

  it.effect("marks a day whose order numbers differ", () =>
    Effect.gen(function* () {
      const differs: BrokerCodesStatus = {
        ...COMPLETE,
        orderNumbers: { ajaib: 10, stockbit: 5, differences: 4, corrected: 4 },
      }
      assert.isTrue(
        (yield* dayView(Option.some(differs), Option.none(), false))
          .orderNumbersDiffer
      )
    })
  )

  it.effect("measures a walk by its codes, else its trades' total", () =>
    Effect.gen(function* () {
      const walk = {
        state: "walking",
        walk: "newest",
        day: DAY,
        feed: "Ajaib",
      } as const
      const trades = { fetched: 460_000, of: 1_000_000, perSecond: null }
      assert.deepStrictEqual(
        yield* walkProgress({ ...walk, trades }),
        Option.some({
          done: 460_000,
          of: 1_000_000,
          text: "460,000 of 1,000,000 trades",
        })
      )
      assert.deepStrictEqual(
        yield* walkProgress({
          ...walk,
          trades,
          stockCodes: { done: 12, of: 900 },
        }),
        Option.some({ done: 12, of: 900, text: "12 of 900 codes" })
      )
      // Until the total is known.
      assert.deepStrictEqual(
        yield* walkProgress({ ...walk, trades: { ...trades, of: null } }),
        Option.none()
      )
      assert.deepStrictEqual(yield* walkProgress(walk), Option.none())
    })
  )

  it.effect("marks a day the extra target holds less of", () =>
    Effect.gen(function* () {
      const less: BrokerCodesStatus = {
        ...COMPLETE,
        complete: false,
        missing: [[TradeNumber.make("1"), TradeNumber.make("10")]],
        missingCount: 10,
        sources: { ajaib: 990, stockbit: 0 },
      }
      assert.isTrue(
        (yield* dayView(Option.some(COMPLETE), Option.some(less), false)).behind
      )
      assert.isFalse(
        (yield* dayView(Option.some(COMPLETE), Option.some(COMPLETE), false))
          .behind
      )
      // Lacking what Production lacks is not behind.
      assert.isFalse(
        (yield* dayView(Option.some(less), Option.some(less), false)).behind
      )
    })
  )

  it.effect("shows the walk's trades of N, pace and time left", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        yield* walkView({
          state: "walking",
          walk: "newest",
          day: DAY,
          feed: "Stockbit",
          trades: { fetched: 460_000, of: 1_000_000, perSecond: 300 },
        }),
        {
          walk: "Stockbit, 2026-11-12 (newest closed day)",
          phase: "",
          trades: "460,000 of 1,000,000 trades",
          codes: "",
          pace: "300 trades/s",
          left: "30 min left",
        }
      )
      assert.deepStrictEqual(
        yield* walkView({
          state: "walking",
          walk: "history",
          day: DAY,
          feed: "Stockbit",
        }),
        {
          walk: "Stockbit, 2026-11-12 (History)",
          phase: "",
          trades: "",
          codes: "",
          pace: "",
          left: "",
        }
      )
    })
  )

  it.effect("shows the Done Details walk's codes done of the day's", () =>
    Effect.gen(function* () {
      const doneDetails = {
        state: "walking",
        walk: "newest",
        day: DAY,
        feed: "Ajaib",
        route: "done-details",
        phase: { step: "fetching", since: Date.parse("2026-11-12T17:02:00Z") },
      } as const
      assert.deepStrictEqual(
        yield* walkView({ ...doneDetails, stockCodes: { done: 12, of: 900 } }),
        {
          walk: "Ajaib Done Details, 2026-11-12 (newest closed day)",
          phase: "fetching since 00:02",
          trades: "",
          codes: "12 of 900 codes",
          pace: "",
          left: "",
        }
      )
      // Before its first code.
      assert.strictEqual((yield* walkView(doneDetails)).codes, "")
    })
  )

  it.effect("shows the History walk running, waiting or finished", () =>
    Effect.gen(function* () {
      const walking = {
        state: "walking",
        walk: "history",
        day: DAY,
        feed: "Stockbit",
      } as const
      const position = Option.some({
        oldest: WibDate.make("2026-04-24"),
        filled: WibDate.make("2025-10-03"),
        ended: false,
      })
      assert.strictEqual(
        yield* historyView(position, Option.some(walking)),
        "Running. Reached 2025-10-03, up to 2026-04-24."
      )
      assert.strictEqual(
        yield* historyView(position, Option.some({ ...walking, walk: "gaps" })),
        "Waiting. Reached 2025-10-03, up to 2026-04-24."
      )
      assert.strictEqual(
        yield* historyView(
          Option.map(position, (kept) => ({ ...kept, ended: true })),
          Option.none()
        ),
        "Finished."
      )
      assert.strictEqual(
        yield* historyView(
          Option.some({ oldest: WibDate.make("2026-04-24"), ended: false }),
          Option.none()
        ),
        "Waiting. No day reached yet, up to 2026-04-24."
      )
      assert.strictEqual(
        yield* historyView(Option.none(), Option.none()),
        "Waiting. No day reached yet."
      )
    })
  )
})

describe("the walk's phase", () => {
  it.effect("says what the walk is doing and since when, in WIB", () =>
    Effect.gen(function* () {
      const wibAt = (time: string) => Date.parse(`2026-11-20T${time}+07:00`)
      const phaseOf = (phase: WalkPhase) =>
        Effect.map(
          walkView({
            state: "walking",
            walk: "newest",
            day: DAY,
            feed: "Ajaib",
            phase,
          }),
          (view) => view.phase
        )
      assert.strictEqual(
        yield* phaseOf({ step: "awaiting-close", since: wibAt("16:35:10") }),
        "waiting for Ajaib's close since 16:35"
      )
      assert.strictEqual(
        yield* phaseOf({
          step: "awaiting-token",
          since: wibAt("17:02:00"),
          reloads: 0,
        }),
        "waiting for a fresh Ajaib token since 17:02"
      )
      assert.strictEqual(
        yield* phaseOf({
          step: "awaiting-token",
          since: wibAt("17:02:00"),
          reloads: 3,
        }),
        "waiting for a fresh Ajaib token since 17:02, tab reloaded 3×"
      )
      assert.strictEqual(
        yield* phaseOf({ step: "fetching", since: wibAt("17:05:00") }),
        "fetching since 17:05"
      )
      // The tape walk names its pass and page, of the pass's pages.
      assert.strictEqual(
        yield* phaseOf({
          step: "fetching",
          since: wibAt("17:05:00"),
          pass: "second",
          page: 7,
          pages: 23,
        }),
        "fetching since 17:05, second pass, page 7 of 23"
      )
    })
  )

  it.effect(
    "while a call retries, says its stall cause, failed calls in a row and whether the walk token changed",
    () =>
      Effect.gen(function* () {
        const since = Date.parse("2026-11-20T17:05:00+07:00")
        const phaseOf = (phase: WalkPhase) =>
          Effect.map(
            walkView({
              state: "walking",
              walk: "newest",
              day: DAY,
              feed: "Ajaib",
              phase,
            }),
            (view) => view.phase
          )
        assert.strictEqual(
          yield* phaseOf({
            step: "fetching",
            since,
            stall: { kind: "refused-token", failures: 1, tokenChanged: false },
          }),
          "fetching since 17:05, retrying: Ajaib refused the walk token, 1 call failed in a row, walk token unchanged"
        )
        assert.strictEqual(
          yield* phaseOf({
            step: "fetching",
            since,
            stall: { kind: "no-answer", failures: 2, tokenChanged: true },
          }),
          "fetching since 17:05, retrying: the Ajaib tab got no answer, 2 calls failed in a row, walk token changed since the first"
        )
        // The stall cause follows the tape walk's pass and page.
        assert.strictEqual(
          yield* phaseOf({
            step: "fetching",
            since,
            pass: "first",
            page: 1,
            pages: 22,
            stall: { kind: "timeout", failures: 3, tokenChanged: false },
          }),
          "fetching since 17:05, first pass, page 1 of 22, retrying: the Ajaib tab didn't answer in time, 3 calls failed in a row, walk token unchanged"
        )
        assert.strictEqual(
          yield* phaseOf({
            step: "awaiting-close",
            since,
            stall: { kind: "timeout", failures: 12, tokenChanged: false },
          }),
          "waiting for Ajaib's close since 17:05, retrying: the Ajaib tab didn't answer in time, 12 calls failed in a row, walk token unchanged"
        )
        assert.strictEqual(
          yield* phaseOf({
            step: "awaiting-token",
            since,
            reloads: 2,
            stall: { kind: "refused-token", failures: 3, tokenChanged: true },
          }),
          "waiting for a fresh Ajaib token since 17:05, tab reloaded 2×, retrying: Ajaib refused the walk token, 3 calls failed in a row, walk token changed since the first"
        )
      })
  )
})
