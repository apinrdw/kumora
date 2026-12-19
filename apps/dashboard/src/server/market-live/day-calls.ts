// The calls one Durable Object or the reconcile cron makes to another: a
// poke to a day's object, and the day index's strip and posts. Each runs on
// the request's WorkerEnv.
import { decodeDayStrip, type WibDate } from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Effect, Schema } from "effect"

import {
  DAY_INDEX,
  DayIndexPath,
  ObjectPath,
  decodeUnbuildable,
  type DayIndexColdPath,
} from "./routes.ts"

// A trading-day object answered a poke with neither 202 nor 204.
class PokeRefused extends Schema.TaggedError<PokeRefused>()("PokeRefused", {
  path: Schema.String,
  status: Schema.Int,
}) {}

// POSTs `path` to `day`'s object: true on 202, false on 204.
export const pokeDay = (path: (typeof ObjectPath)["brokerTotals" | "move"]) =>
  Effect.fnUntraced(function* (day: WibDate) {
    const object = (yield* WorkerEnv).TRADING_DAY.getByName(day)
    const response = yield* Effect.tryPromise((): Promise<Response> =>
      object.fetch(new URL(path, "https://trading-day.invalid"), {
        method: "POST",
      })
    )
    if (response.status === 202) return true
    if (response.status === 204) return false
    return yield* new PokeRefused({ path, status: response.status })
  })

// A trading-day object answered Market Summary's ask with an error.
class UnbuildableRefused extends Schema.TaggedError<UnbuildableRefused>()(
  "UnbuildableRefused",
  { status: Schema.Int }
) {}

// Decision: a sealed day records that it is unbuildable; Market Summary asks it
// (apps/dashboard/docs/adr/0185-a-sealed-day-records-that-it-is-unbuildable-for-market-summary-to-ask.md)
//
// Whether `day`'s object says the reconcile or its last build found it
// unbuildable. An object that can't be reached or answers an error fails
// typed.
export const askUnbuildable = Effect.fnUntraced(function* (day: WibDate) {
  const object = (yield* WorkerEnv).TRADING_DAY.getByName(day)
  const response = yield* Effect.tryPromise((): Promise<Response> =>
    object.fetch(new URL(ObjectPath.unbuildable, "https://trading-day.invalid"))
  )
  if (!response.ok)
    return yield* new UnbuildableRefused({ status: response.status })
  const answer = yield* decodeUnbuildable(
    yield* Effect.tryPromise(() => response.text())
  )
  return answer.unbuildable
})

const dayIndex = Effect.gen(function* () {
  return (yield* WorkerEnv).MARKET_LIVE_INDEX.getByName(DAY_INDEX)
})

// The index answered a call with an error: a post it didn't take, or a
// strip it didn't give; its caller retries.
class IndexRefused extends Schema.TaggedError<IndexRefused>()("IndexRefused", {
  path: Schema.String,
  status: Schema.Int,
}) {}

// The day index's rows. An index that can't be reached or answers an error
// fails typed, never as a defect, so a caller's retry sees it.
// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
export const stripDays = Effect.gen(function* () {
  const index = yield* dayIndex
  const response = yield* Effect.tryPromise((): Promise<Response> =>
    index.fetch(new URL(DayIndexPath, "https://day-index.invalid"))
  )
  if (!response.ok)
    return yield* new IndexRefused({
      path: DayIndexPath,
      status: response.status,
    })
  const strip = yield* decodeDayStrip(
    yield* Effect.tryPromise(() => response.text())
  )
  return strip.days
})

// POSTs `body` to the day index at `path`: a sealed day's row, or a moved
// day's date to mark it cold.
export const postToIndex = Effect.fnUntraced(function* (
  path: typeof DayIndexPath | typeof DayIndexColdPath,
  body: string
) {
  const index = yield* dayIndex
  const response = yield* Effect.tryPromise((): Promise<Response> =>
    index.fetch(new URL(path, "https://day-index.invalid"), {
      method: "POST",
      body,
    })
  )
  if (!response.ok)
    return yield* new IndexRefused({ path, status: response.status })
})
