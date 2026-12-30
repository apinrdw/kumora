// The day volumes backfill: a cold day moved before its lots by minute were
// stored (`dayVolumes` in cold-bucket.ts) answers a baseline's ask 404, and
// the baseline skips it. `POST /api/admin/day-volumes/<date>` builds them
// from the day's stored candles, as its object built them before the move,
// and stores them. An admin runs it once over every cold day.
// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
import { gunzipSync } from "node:zlib"

import { DateTime, Effect, Option, Schema } from "effect"
import {
  StockCode,
  WibDate,
  decodeRecordedCandles,
  type StockCode as Code,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"

import { storeFailure } from "../store-failure.ts"
import { adminAnswer, adminGate, methodRefused, refused } from "./admin-gate.ts"
import { answerKey, dayKeys, putObject, type DayBucket } from "./cold-bucket.ts"
import { dayVolumesAnswer } from "./volume-baselines.ts"

// The bucket's listing, which the move's own steps never need.
export interface ListedDayBucket extends DayBucket {
  readonly list: (options: {
    readonly prefix: string
    readonly cursor?: string
  }) => Promise<{
    readonly objects: ReadonlyArray<{ readonly key: string }>
    readonly truncated: boolean
    readonly cursor?: string
  }>
}

// A stored answer is missing or doesn't decode: the day is not as its move
// left it, and nothing is stored for it.
class StoredCandlesUnread extends Schema.TaggedError<StoredCandlesUnread>()(
  "StoredCandlesUnread",
  { key: Schema.String, cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(storeFailure(`Reading ${this.key}`, this.cause))
  }
}

const SUFFIX = ".json.gz"
const decodeCode = Schema.decodeUnknownOption(StockCode)

// Every code with a stored Candles answer, from the keys under its folder.
const storedCandleCodes = Effect.fnUntraced(function* (
  bucket: ListedDayBucket,
  prefix: string
) {
  const codes: Array<Code> = []
  let cursor: string | undefined
  do {
    const page = yield* Effect.tryPromise({
      try: () =>
        bucket.list(cursor === undefined ? { prefix } : { prefix, cursor }),
      catch: (cause) => new StoredCandlesUnread({ key: prefix, cause }),
    })
    for (const { key } of page.objects) {
      const code = decodeCode(key.slice(prefix.length, -SUFFIX.length))
      if (Option.isSome(code)) codes.push(code.value)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor !== undefined)
  return codes.sort()
})

// One code's minutes with lots, ascending, from its stored Candles answer.
const storedMinuteVolumes = Effect.fnUntraced(function* (
  bucket: ListedDayBucket,
  date: WibDate,
  code: Code
) {
  const key = yield* answerKey(date, { _tag: "Candles", code })
  if (key === undefined) return []
  const unread = (cause: unknown) => new StoredCandlesUnread({ key, cause })
  const stored = yield* Effect.tryPromise({
    try: () => bucket.get(key),
    catch: unread,
  })
  if (stored === null) return yield* unread("missing")
  const bytes = yield* Effect.tryPromise({
    try: () => new Response(stored.body).arrayBuffer(),
    catch: unread,
  })
  const answer = yield* decodeRecordedCandles(
    new TextDecoder().decode(gunzipSync(new Uint8Array(bytes)))
  ).pipe(Effect.mapError(unread))
  return answer.candles
    .filter((candle) => candle.volume > 0)
    .map((candle) => ({
      minute: DateTime.toEpochMillis(candle.minute),
      lots: candle.volume,
    }))
})

// What the backfill did for one day: stored its lots; found them stored;
// or found no cold day, whose object still answers them itself.
export type Backfilled = "Stored" | "Present" | "NotCold"

export const backfillDayVolumes = Effect.fnUntraced(function* (
  bucket: ListedDayBucket,
  date: WibDate
) {
  const keys = yield* dayKeys(date)
  const head = (key: string) =>
    Effect.tryPromise({
      try: () => bucket.get(key),
      catch: (cause) => new StoredCandlesUnread({ key, cause }),
    })
  if ((yield* head(keys.manifest)) === null) return "NotCold" as Backfilled
  if ((yield* head(keys.dayVolumes)) !== null) return "Present" as Backfilled
  // Encoding a code's decoded lots can't fail, as on a hot day.
  const answer = yield* dayVolumesAnswer(true, {
    candleCodes: storedCandleCodes(bucket, `${keys.answers}/candles/`),
    minuteVolumesOf: (code) => storedMinuteVolumes(bucket, date, code),
  }).pipe(Effect.catchTag("SchemaError", Effect.die))
  const text = yield* Effect.promise(() => answer.text())
  yield* putObject(bucket, keys.dayVolumes, text, "application/json")
  return "Stored" as Backfilled
})

const PREFIX = "/api/admin/day-volumes/"
const decodeDate = Schema.decodeUnknownOption(WibDate)

const STATUS: Record<Backfilled, number> = {
  Stored: 201,
  Present: 200,
  NotCold: 409,
}

const answer = Effect.fnUntraced(function* (request: Request, url: URL) {
  if (request.method !== "POST") return yield* methodRefused("POST")
  const denied = yield* adminGate(request, "admin.backfill-day-volumes")
  if (Option.isSome(denied)) return denied.value
  const day = decodeDate(url.pathname.slice(PREFIX.length))
  if (Option.isNone(day))
    return yield* refused(400, "BadRequest", "No such day")
  const bucket: ListedDayBucket = (yield* WorkerEnv).DAYS_BUCKET
  return yield* backfillDayVolumes(bucket, day.value).pipe(
    Effect.flatMap((done) =>
      adminAnswer(STATUS[done], { day: day.value, done })
    ),
    // Nothing is stored; the admin's next call for the day tries again.
    Effect.catchTags({
      StoredCandlesUnread: (error) =>
        Effect.andThen(
          Effect.logError("Day volumes not backfilled", error),
          refused(500, error._tag, `Not read: ${error.key}`)
        ),
      ColdWriteFailed: (error) =>
        Effect.andThen(
          Effect.logError("Day volumes not backfilled", error),
          refused(500, error._tag, `Not written: ${error.key}`)
        ),
    })
  )
})

// The route for a day volumes backfill path, or none for any other.
export const dayVolumesBackfillRoute = (request: Request) =>
  Effect.sync(() => {
    const url = new URL(request.url)
    return url.pathname.startsWith(PREFIX)
      ? Option.some(answer(request, url))
      : Option.none()
  })
