// Each code's volume baseline (spec apinrdw/kumora#974, "Figures"), the
// denominator of its Relative volume: a sealed day's object answers every
// code's regular-board lots by minute (`dayVolumesAnswer`), and today's
// folds the recorded days before it once a day and keeps the result
// (`makeVolumeBaselines`).
import { gunzipSync } from "node:zlib"

import {
  StockCode,
  WibDate,
  decodeRecordedGaps,
  type StockCode as Code,
} from "@workspace/relay"
import type { WorkerEnv } from "@workspace/server"
import { Effect, Schedule, Schema, Scope } from "effect"

import { isIndex } from "../../lib/bubbles.ts"
import {
  baselineVolumeAt,
  earlierDays,
  isPartialDay,
  makeBaselineFold,
  wibMinuteOf,
  type VolumeBaseline,
} from "../../lib/volume-baseline.ts"
import { storeFailure } from "../store-failure.ts"
import { Fact, type Sql } from "./day-store.ts"

const Minutes = Schema.Array(Schema.Tuple([Schema.Int, Schema.Finite]))
const CodeVolumes = Schema.Tuple([StockCode, Minutes])
// The answer's text is `{"codes":[...]}`, each code's entry encoded alone,
// and checked in place: a decoded copy of every entry at once held a day's
// lots twice.
const encodeCodeVolumes = Schema.encodeEffect(
  Schema.fromJsonString(CodeVolumes)
)
const decodeDayVolumes = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ codes: Schema.Array(Schema.Unknown) }))
)
const isCodeVolumes = Schema.is(CodeVolumes)

// A day's lots by code; none for an answer that doesn't decode, which the
// day would answer the same again.
const dayEntries = (text: string) =>
  decodeDayVolumes(text).pipe(
    Effect.map(({ codes }) => {
      const entries = codes.filter(isCodeVolumes)
      return entries.length === codes.length ? entries : undefined
    }),
    Effect.orElseSucceed(() => undefined)
  )

const BaselineJson = Schema.fromJsonString(Minutes)
const encodeCurve = Schema.encodeEffect(BaselineJson)
const decodeCurve = Schema.decodeUnknownEffect(BaselineJson)

const ReadDaysJson = Schema.fromJsonString(Schema.Array(WibDate))
const encodeReadDays = Schema.encodeEffect(ReadDaysJson)

// A day's answer to ObjectPath.dayVolumes with its encoded lots, as its
// object built it or the move stored it (cold-days.ts); and a day's answer
// without them.
export const dayVolumesResponse = (body: ReadableStream | string) =>
  Effect.sync(
    () =>
      new Response(body, { headers: { "Content-Type": "application/json" } })
  )
export const noDayVolumes = Effect.sync(
  () => new Response(null, { status: 404 })
)

// What a day's answer reads of its store: a hot day's SQLite, or a cold
// day's stored candles (day-volumes-backfill.ts).
export interface DayCandles<E = never> {
  // The codes with a candle.
  readonly candleCodes: Effect.Effect<ReadonlyArray<Code>, E>
  // One code's minutes with lots, ascending: each minute's start in epoch
  // ms.
  readonly minuteVolumesOf: (
    code: Code
  ) => Effect.Effect<
    ReadonlyArray<{ readonly minute: number; readonly lots: number }>,
    E
  >
}

// A day's answer to ObjectPath.dayVolumes: every stock's regular-board lots
// by WIB minute of the day once sealed, 404 before, as a day still recording
// would answer lots that change. A code's candles are read and written out
// at a time, so the answer holds its text and one code's rows, never every
// candle of the day (day-volumes-memory.test.ts).
export const dayVolumesAnswer = Effect.fnUntraced(function* <E>(
  sealed: boolean,
  day: DayCandles<E>
) {
  if (!sealed) return yield* noDayVolumes
  const parts: Array<string> = []
  for (const code of yield* day.candleCodes) {
    if (isIndex(code)) continue
    const minutes: Array<readonly [number, number]> = []
    for (const { minute, lots } of yield* day.minuteVolumesOf(code))
      minutes.push([yield* wibMinuteOf(minute), lots])
    if (minutes.length > 0)
      parts.push(yield* encodeCodeVolumes([code, minutes]))
  }
  return yield* dayVolumesResponse(`{"codes":[${parts.join(",")}]}`)
})

const RETRY_AFTER = "1 minute"

const SCHEMA = `CREATE TABLE IF NOT EXISTS volume_baselines (
  code TEXT PRIMARY KEY,
  days INTEGER NOT NULL,
  curve TEXT NOT NULL
) WITHOUT ROWID`

// An earlier day's object answered its lots or relay gaps with an error
// other than 404.
class EarlierDayRefused extends Schema.TaggedError<EarlierDayRefused>()(
  "EarlierDayRefused",
  {
    date: WibDate,
    answer: Schema.Literals(["lots", "gaps"]),
    status: Schema.Int,
  }
) {}

// A day's relay gaps as its object answered them; none for an answer that
// doesn't decode, which the day would answer the same again. A cold day's is
// its stored gzip, which this inflates unless the fetch already did: JSON
// never starts with gzip's magic bytes.
const dayGapsOf = (response: Response) =>
  Effect.tryPromise(() => response.arrayBuffer()).pipe(
    Effect.flatMap((buffer) => {
      const bytes = new Uint8Array(buffer)
      return Effect.try(() =>
        new TextDecoder().decode(
          bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes
        )
      ).pipe(
        Effect.flatMap(decodeRecordedGaps),
        Effect.map(({ gaps }) => gaps),
        Effect.orElseSucceed(() => undefined)
      )
    })
  )

// SQLite refused the read's rows or the fact of its days.
class BaselinesNotStored extends Schema.TaggedError<BaselinesNotStored>()(
  "BaselinesNotStored",
  { cause: Schema.Defect() }
) {
  override get message() {
    return Effect.runSync(
      storeFailure("Storing the volume baselines", this.cause)
    )
  }
}

// Whether a day's relay gaps keep it in the baselines: not a partial day,
// nor one whose gaps don't decode, logged. A day without them stored has
// none known, as the replay reads it (fetchRecordedGaps).
// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
const keptForGaps = Effect.fnUntraced(function* (
  earlier: EarlierDays,
  date: WibDate
) {
  const response = yield* earlier.dayGaps(date)
  if (response.status === 404) return true
  if (!response.ok)
    return yield* new EarlierDayRefused({
      date,
      answer: "gaps",
      status: response.status,
    })
  const gaps = yield* dayGapsOf(response)
  if (gaps !== undefined) return !(yield* isPartialDay(date, gaps))
  yield* Effect.logWarning("A day's relay gaps don't decode; not kept").pipe(
    Effect.annotateLogs({ date })
  )
  return false
})

// What today's object reads its baselines through. Each fails typed, never
// as a defect, so the read's retry sees it.
export interface EarlierDays {
  // The days the day index lists as recorded.
  readonly recorded: Effect.Effect<ReadonlyArray<WibDate>, unknown, WorkerEnv>
  // Asks a day's object for its answer to ObjectPath.dayVolumes.
  readonly dayVolumes: (
    date: WibDate
  ) => Effect.Effect<Response, unknown, WorkerEnv>
  // Asks a day's object for its relay gaps, its recorded Gaps answer.
  readonly dayGaps: (
    date: WibDate
  ) => Effect.Effect<Response, unknown, WorkerEnv>
}

// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
export const makeVolumeBaselines = Effect.fnUntraced(function* (options: {
  readonly date: WibDate
  readonly sql: Sql
  readonly fact: (key: string) => Effect.Effect<string | undefined>
  readonly setFact: (key: string, value: string) => Effect.Effect<void>
  // Never read without it.
  readonly earlier: EarlierDays | undefined
}) {
  const scope = yield* Scope.Scope
  const { sql } = options
  yield* Effect.sync(() => sql.exec(SCHEMA))
  let read = (yield* options.fact(Fact.volumeBaselines)) !== undefined
  let reading = false
  // Bumped when a read lands, so the books' figures are sent again.
  let version = 0
  const held = new Map<Code, VolumeBaseline | undefined>()
  // Whether `held` holds every stored code's, not only those asked one by one.
  let heldEvery = false

  // The read's rows and the fact of its days. SQLite's refusal is a defect
  // in the day store; here it fails the read, which runs again.
  const store = Effect.fnUntraced(
    function* (
      rows: ReadonlyArray<readonly [Code, number, string]>,
      days: string
    ) {
      yield* Effect.sync(() =>
        sql.transaction(() => {
          sql.exec("DELETE FROM volume_baselines")
          for (const row of rows)
            sql.exec("INSERT INTO volume_baselines VALUES (?, ?, ?)", ...row)
        })
      )
      yield* options.setFact(Fact.volumeBaselines, days)
    },
    Effect.catchDefect((cause) =>
      Effect.fail(new BaselinesNotStored({ cause }))
    )
  )

  const fold = Effect.fnUntraced(function* (earlier: EarlierDays) {
    const days = yield* earlierDays(yield* earlier.recorded, options.date)
    const folded = yield* makeBaselineFold
    const kept: Array<WibDate> = []
    for (const date of days) {
      // A partial day's lots are never asked for.
      if (!(yield* keptForGaps(earlier, date))) continue
      const response = yield* earlier.dayVolumes(date)
      // The day index lists the day, so a 404 is a day whose lots were
      // never stored: a short baseline, which a warning makes visible.
      if (response.status === 404) {
        yield* Effect.logWarning("A recorded day has no lots; not kept").pipe(
          Effect.annotateLogs({ date })
        )
        continue
      }
      if (!response.ok)
        return yield* new EarlierDayRefused({
          date,
          answer: "lots",
          status: response.status,
        })
      const entries = yield* dayEntries(
        yield* Effect.tryPromise(() => response.text())
      )
      if (entries === undefined) {
        yield* Effect.logWarning("A day's lots don't decode; not kept", date)
        continue
      }
      yield* folded.add(entries)
      kept.push(date)
    }
    const rows: Array<readonly [Code, number, string]> = []
    for (const [code, baseline] of yield* folded.baselines)
      rows.push([code, baseline.days, yield* encodeCurve(baseline.curve)])
    yield* store(rows, yield* encodeReadDays(kept))
    held.clear()
    heldEvery = false
    read = true
    version++
  })

  // Reads once a day, beside the books: a failed read is logged and tried
  // again a minute on; later calls change nothing.
  const load = Effect.suspend(() => {
    const { earlier } = options
    if (read || reading || earlier === undefined) return Effect.void
    reading = true
    return fold(earlier).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning("Volume baselines not read", cause)
      ),
      Effect.retry(Schedule.spaced(RETRY_AFTER)),
      Effect.ensuring(Effect.sync(() => (reading = false))),
      Effect.forkIn(scope),
      Effect.asVoid
    )
  })

  const baselineOf = Effect.fnUntraced(function* (code: Code) {
    if (held.has(code)) return held.get(code)
    const [row] = sql.exec(
      "SELECT days, curve FROM volume_baselines WHERE code = ?",
      code
    )
    const baseline =
      row === undefined
        ? undefined
        : {
            days: Number(row.days),
            curve: yield* Effect.orDie(decodeCurve(String(row.curve))),
          }
    held.set(code, baseline)
    return baseline
  })

  // A code's mean lots up to the minute `at` falls in; none without a
  // baseline, or before its days traded.
  const at = Effect.fnUntraced(function* (code: Code, epochMs: number) {
    if (!read) return undefined
    const baseline = yield* baselineOf(code)
    if (baseline === undefined) return undefined
    return yield* baselineVolumeAt(baseline, yield* wibMinuteOf(epochMs))
  })

  // Every stored code's mean lots up to the minute `at` falls in, rounded to
  // hundredths of a lot, which RVOL's tenths never show; a code with none by
  // then is left out. Rows are read once per read landed.
  const everyAt = Effect.fnUntraced(function* (epochMs: number) {
    const every: Record<Code, number> = {}
    if (!read) return every
    if (!heldEvery) {
      const rows = sql.exec("SELECT code, days, curve FROM volume_baselines")
      for (const row of rows)
        held.set(StockCode.make(String(row.code)), {
          days: Number(row.days),
          curve: yield* Effect.orDie(decodeCurve(String(row.curve))),
        })
      heldEvery = true
    }
    const minute = yield* wibMinuteOf(epochMs)
    for (const [code, baseline] of held) {
      if (baseline === undefined) continue
      const lots = yield* baselineVolumeAt(baseline, minute)
      if (lots !== undefined) every[code] = Math.round(lots * 100) / 100
    }
    return every
  })

  // Changes when every baseline's reading may: each minute, and when a read
  // lands.
  const stamp = (epochMs: number) =>
    Effect.map(wibMinuteOf(epochMs), (minute) => `${minute}|${version}`)

  return { load, at, everyAt, stamp }
})
