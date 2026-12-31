// How a move's step writes to R2 (apinrdw/kumora#1042): a put to R2 from the
// day's object takes most of a second, so a step overlaps its writes, at
// most a bounded number at once to keep within the isolate's memory; and a
// refused write still fails the whole step, and its retry puts only what
// the failed try didn't (apinrdw/kumora#1087).
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import type { WorkerEnv } from "@workspace/server"
import { Effect } from "effect"

import {
  answerKey,
  dayKeys,
  type DayBucket,
} from "@/server/market-live/cold-bucket"
import {
  moveStep,
  type DayToMove,
  type MoveProgress,
} from "@/server/market-live/cold-days"

import { retainedBytes } from "../../support/retained-heap.ts"
import { env } from "./day-harness"
import { memoryDayBucket } from "./memory-day-bucket"

const DAY = WibDate.make("2026-11-09")
const CODES = Array.from({ length: 40 }, (_, index) =>
  StockCode.make(`C${String(index).padStart(3, "0")}`)
)
const PER_CODE = ["Candles", "Sweeps", "SweepBrokers", "Heatmap"] as const

// A memory bucket whose every put waits a few milliseconds, as R2 does, and
// that tracks the most puts in flight at once.
const slowBucket = () => {
  const days = memoryDayBucket()
  const flight = { inFlight: 0, most: 0 }
  const bucket: DayBucket = {
    ...days.bucket,
    put: (key, body, options) =>
      Effect.runPromise(
        Effect.gen(function* () {
          flight.inFlight += 1
          flight.most = Math.max(flight.most, flight.inFlight)
          yield* Effect.sleep("3 millis")
          return yield* Effect.promise(() =>
            days.bucket.put(key, body, options)
          )
        }).pipe(Effect.ensuring(Effect.sync(() => (flight.inFlight -= 1))))
      ),
  }
  return { ...days, bucket, flight }
}

const unread = Effect.die("This step does not read it")
const nothing = { recorded: Effect.succeed(false), codes: Effect.succeed([]) }
const day: DayToMove = {
  answer: (resource) =>
    Effect.sync(() => new Response(JSON.stringify(resource))),
  buildSweepBrokers: () => Effect.succeed(true),
  status: unread,
  dayValues: unread,
  dayVolumes: unread,
  bookEvents: nothing,
  orderFlowEvents: nothing,
  codes: Effect.succeed(CODES),
  tape: { below: () => unread, codes: () => unread, complete: unread },
  books: { codes: Effect.succeed([]), chunksOf: () => unread },
  orderQueues: { levels: () => unread, snapshotsOf: () => unread },
}

const MIB = 1024 * 1024

const step = (
  bucket: DayBucket,
  progress: MoveProgress,
  moving: DayToMove = day,
  retry = false
) =>
  (
    moveStep(
      DAY,
      { bucket, markCold: Effect.void },
      moving,
      progress,
      retry
    ) as Effect.Effect<MoveProgress, unknown, WorkerEnv>
  ).pipe(Effect.provide(env))

const viewKeys = Effect.forEach(CODES, (code) =>
  Effect.forEach(PER_CODE, (_tag) => answerKey(DAY, { _tag, code }))
).pipe(Effect.map((keys) => keys.flat().map((key) => key!)))

describe("a move's step", () => {
  it.live("overlaps its writes to R2, at most 8 at once", () =>
    Effect.gen(function* () {
      const days = slowBucket()
      const next = yield* step(days.bucket, { _tag: "Answers" })
      assert.deepStrictEqual(next, { _tag: "Tape", tape: { segments: [] } })
      for (const key of yield* viewKeys) assert.isTrue(days.objects.has(key))
      assert.isAbove(days.flight.most, 1)
      assert.isAtMost(days.flight.most, 8)
    })
  )

  it.live(
    "fails whole when R2 refuses one write, naming the step, and its retry puts only the objects the failed try didn't",
    () =>
      Effect.gen(function* () {
        const days = slowBucket()
        const keys = yield* viewKeys
        const refused = keys[keys.length / 2]!
        days.refused.add(refused)
        const failed = yield* Effect.flip(
          step(days.bucket, { _tag: "Answers", after: CODES[0]! })
        )
        assert.propertyVal(failed, "_tag", "MoveStepFailed")
        assert.match(
          String((failed as { message: string }).message),
          /^Answers after C000: \d+ written, 0 already stored, last put days\/2026-11-09\//
        )
        assert.propertyVal(
          (failed as { cause: unknown }).cause,
          "message",
          `Writing ${refused} failed: R2 is unavailable`
        )
        assert.isFalse(days.objects.has(refused))
        const firstTry = days.puts.length
        assert.isAbove(firstTry, 0)

        days.refused.clear()
        const next = yield* step(
          days.bucket,
          { _tag: "Answers", after: CODES[0]! },
          day,
          true
        )
        assert.deepStrictEqual(next, { _tag: "Tape", tape: { segments: [] } })
        // Each key put once over both tries.
        assert.strictEqual(new Set(days.puts).size, days.puts.length)
        const clean = slowBucket()
        yield* step(clean.bucket, { _tag: "Answers", after: CODES[0]! })
        assert.deepStrictEqual(days.objects, clean.objects)
        assert.deepStrictEqual([...days.puts].sort(), [...clean.puts].sort())
      })
  )

  // Each code's book and each Order queue level is its own object, put one
  // at a time.
  it.live(
    "puts each book and each Order queue level once over a failed try and its retry",
    () =>
      Effect.gen(function* () {
        const days = slowBucket()
        const codes = CODES.slice(0, 5)
        const levels = codes.map((code) => ({ code, price: 100 }))
        const moving: DayToMove = {
          ...day,
          books: {
            codes: Effect.succeed(codes),
            chunksOf: () => Effect.succeed([]),
          },
          orderQueues: {
            levels: (after, limit) =>
              Effect.succeed(
                levels
                  .filter(
                    (level) => after === undefined || level.code > after.code
                  )
                  .slice(0, limit)
              ),
            snapshotsOf: () => Effect.succeed([]),
          },
        }
        const keys = yield* dayKeys(DAY)
        for (const [progress, refused] of [
          [{ _tag: "Books" }, keys.book(codes[2]!)],
          [{ _tag: "OrderQueues" }, keys.orderQueue(codes[2]!, 100)],
        ] as const) {
          days.refused.add(refused)
          const failed = yield* Effect.flip(step(days.bucket, progress, moving))
          assert.propertyVal(failed, "_tag", "MoveStepFailed")
          days.refused.clear()
          yield* step(days.bucket, progress, moving, true)
        }
        assert.lengthOf(days.puts, 2 * codes.length)
        assert.strictEqual(new Set(days.puts).size, days.puts.length)
      })
  )

  it.live(
    "puts every object of a step that is not a retry, even one already stored",
    () =>
      Effect.gen(function* () {
        const days = slowBucket()
        yield* step(days.bucket, { _tag: "Answers", after: CODES[0]! })
        const once = days.puts.length
        yield* step(days.bucket, { _tag: "Answers", after: CODES[0]! })
        assert.strictEqual(days.puts.length, 2 * once)
      })
  )

  // Decision in cold-days.ts: a cold move takes one bounded step per alarm.
  it.live(
    "holds only the answers it is writing, never the whole run's",
    () =>
      Effect.gen(function* () {
        const PIECES = 4
        const piece = new TextEncoder().encode("x".repeat(MIB))
        const days = slowBucket()
        const base = retainedBytes()
        let held = 0
        const streaming: DayToMove = {
          ...day,
          codes: Effect.succeed(CODES.slice(0, 12)),
          // Each answer streams PIECES MiB; the run's 48 would hold 48 MiB
          // or more at once.
          answer: () =>
            Effect.sync(() => {
              let sent = 0
              return new Response(
                new ReadableStream<Uint8Array<ArrayBuffer>>({
                  pull: (controller) => {
                    held = Math.max(held, retainedBytes() - base)
                    if (sent === PIECES) return controller.close()
                    sent += 1
                    controller.enqueue(piece.slice())
                  },
                })
              )
            }),
        }
        yield* step(days.bucket, { _tag: "Answers" }, streaming)
        assert.isBelow(held, 24 * MIB, `${(held / MIB).toFixed(1)} MiB held`)
      }),
    { timeout: 60_000 }
  )
})
