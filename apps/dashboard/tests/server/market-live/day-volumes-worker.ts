// A Node worker thread that builds a sealed day's lots by minute
// (`dayVolumesAnswer`) from a day store seeded with `codes` stocks, each
// trading in every one of `minutes` minutes, then, for "fold", today's volume
// baselines from `days` such days (`makeVolumeBaselines`). It posts what it
// built, or the failure. It runs in plain Node, outside Vitest's aliases.
import "../holdings/src-alias.ts"

import { parentPort, workerData } from "node:worker_threads"

import { StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { makeDayStore } from "../../../src/server/market-live/day-store.ts"
import {
  dayVolumesAnswer,
  makeVolumeBaselines,
} from "../../../src/server/market-live/volume-baselines.ts"
import { memorySql } from "./sql.ts"

export interface DayVolumesSeed {
  readonly build: "answer" | "fold"
  readonly codes: number
  readonly minutes: number
  readonly days: number
}

const { build, codes, minutes, days } = workerData as DayVolumesSeed

const CODES = Array.from({ length: codes }, (_, k) =>
  StockCode.make(`S${String(k).padStart(3, "0")}`)
)
// 09:00 WIB.
const FIRST = Date.parse("2026-11-09T02:00:00Z")

// The sealed day's answer, its candles in a store of their own.
const answer = Effect.gen(function* () {
  const sql = memorySql()
  const store = yield* makeDayStore(sql)
  sql.transaction(() => {
    for (const code of CODES)
      for (let minute = 0; minute < minutes; minute++)
        sql.exec(
          `INSERT INTO candles (code, minute, open_order, open, close_order,
             close, close_time, high, low, volume, value, frequency)
           VALUES (?, ?, 0, 1, 0, 1, 0, 1, 1, ?, 1, 1)`,
          code,
          FIRST + minute * 60_000,
          1 + ((minute * 7) % 9_999)
        )
  })
  const response = yield* dayVolumesAnswer(true, store)
  return yield* Effect.promise(() => response.text())
})

// Today's baselines read from `days` earlier days, each answering `text`.
const fold = (text: string) =>
  Effect.gen(function* () {
    const facts = new Map<string, string>()
    const baselines = yield* makeVolumeBaselines({
      date: WibDate.make("2026-12-16"),
      sql: memorySql(),
      fact: (key) => Effect.succeed(facts.get(key)),
      setFact: (key, value) => Effect.sync(() => void facts.set(key, value)),
      earlier: {
        recorded: Effect.succeed(
          Array.from({ length: days }, (_, k) =>
            WibDate.make(
              new Date(Date.UTC(2026, 9, 1 + k)).toISOString().slice(0, 10)
            )
          )
        ),
        dayVolumes: () => Effect.sync(() => new Response(text)),
        dayGaps: () => Effect.sync(() => new Response('{"gaps":[]}')),
      },
    })
    yield* baselines.load
    const noon = FIRST + 3 * 3_600_000
    let lots = yield* baselines.at(CODES.at(-1)!, noon)
    while (lots === undefined) {
      yield* Effect.sleep("20 millis")
      lots = yield* baselines.at(CODES.at(-1)!, noon)
    }
    return lots
  })

const run = Effect.gen(function* () {
  const text = yield* answer
  if (build === "answer") return `${text.length} bytes`
  return `${yield* Effect.scoped(fold(text))} lots by noon`
})

// The earlier days here answer from memory and read no binding, so the
// WorkerEnv their type asks for is never used.
void Effect.runPromise(run as Effect.Effect<string, unknown>).then(
  (built) => parentPort!.postMessage(built),
  (error: unknown) => parentPort!.postMessage(`failed: ${String(error)}`)
)
