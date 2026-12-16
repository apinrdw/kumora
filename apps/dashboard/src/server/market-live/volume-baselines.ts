// Each code's volume baseline (spec apinrdw/kumora#974, "Figures"), the
// denominator of its Relative volume: a sealed day's object answers every
// code's regular-board lots by minute (`dayVolumesAnswer`), and today's
// folds the recorded days before it once a day and keeps the result
// (`makeVolumeBaselines`).
import {
  INDEX_CODES,
  StockCode,
  WibDate,
  type StockCode as Code,
} from "@workspace/relay"
import type { WorkerEnv } from "@workspace/server"
import { Effect, Schedule, Schema, Scope } from "effect"

import {
  baselineVolumeAt,
  makeBaselineFold,
  wibMinuteOf,
  type MinuteVolumes,
  type VolumeBaseline,
} from "../../lib/volume-baseline.ts"
import { Fact, type Sql } from "./day-store.ts"

const Minutes = Schema.Array(Schema.Tuple([Schema.Int, Schema.Finite]))
const DayVolumesJson = Schema.fromJsonString(
  Schema.Struct({ codes: Schema.Array(Schema.Tuple([StockCode, Minutes])) })
)
const encodeDayVolumes = Schema.encodeEffect(DayVolumesJson)
const decodeDayVolumes = Schema.decodeUnknownEffect(DayVolumesJson)

const BaselineJson = Schema.fromJsonString(Minutes)
const encodeCurve = Schema.encodeEffect(BaselineJson)
const decodeCurve = Schema.decodeUnknownEffect(BaselineJson)

const ReadDaysJson = Schema.fromJsonString(Schema.Array(WibDate))
const encodeReadDays = Schema.encodeEffect(ReadDaysJson)

export const dayVolumesResponse = (body: ReadableStream | string) =>
  new Response(body, { headers: { "Content-Type": "application/json" } })
export const noDayVolumes = () => new Response(null, { status: 404 })

const INDICES: ReadonlySet<Code> = new Set(INDEX_CODES)

// A day's answer to ObjectPath.dayVolumes: every stock's regular-board lots
// by WIB minute of the day once sealed, 404 before, as a day still recording
// would answer lots that change.
export const dayVolumesAnswer = Effect.fnUntraced(function* (
  sealed: boolean,
  rows: Effect.Effect<
    ReadonlyArray<{
      readonly code: Code
      readonly minute: number
      readonly lots: number
    }>
  >
) {
  if (!sealed) return noDayVolumes()
  const codes: Array<readonly [Code, Array<readonly [number, number]>]> = []
  for (const { code, minute, lots } of yield* rows) {
    if (INDICES.has(code)) continue
    if (codes.at(-1)?.[0] !== code) codes.push([code, []])
    codes.at(-1)![1].push([yield* wibMinuteOf(minute), lots])
  }
  return dayVolumesResponse(yield* encodeDayVolumes({ codes }))
})

// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (apps/dashboard/docs/adr/0177-today-s-object-keeps-every-code-s-volume-baseline.md)
const LOOK_BACK_DAYS = 40
const RETRY_AFTER = "1 minute"

const SCHEMA = `CREATE TABLE IF NOT EXISTS volume_baselines (
  code TEXT PRIMARY KEY,
  days INTEGER NOT NULL,
  curve TEXT NOT NULL
) WITHOUT ROWID`

// An earlier day's object answered neither its lots nor 404.
class DayVolumesRefused extends Schema.TaggedError<DayVolumesRefused>()(
  "DayVolumesRefused",
  { date: WibDate, status: Schema.Int }
) {}

// What today's object reads its baselines through.
export interface EarlierDays {
  // The days the day index lists as recorded.
  readonly recorded: Effect.Effect<ReadonlyArray<WibDate>, unknown, WorkerEnv>
  // Asks a day's object for its answer to ObjectPath.dayVolumes.
  readonly dayVolumes: (
    date: WibDate
  ) => Effect.Effect<Response, unknown, WorkerEnv>
}

// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (apps/dashboard/docs/adr/0177-today-s-object-keeps-every-code-s-volume-baseline.md)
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

  const fold = Effect.fnUntraced(function* (earlier: EarlierDays) {
    const days = [...(yield* earlier.recorded)]
      .filter((day) => day < options.date)
      .sort()
      .reverse()
      .slice(0, LOOK_BACK_DAYS)
    const folded = yield* makeBaselineFold
    const kept: Array<WibDate> = []
    for (const date of days) {
      const response = yield* earlier.dayVolumes(date)
      if (response.status === 404) continue
      if (!response.ok)
        return yield* new DayVolumesRefused({ date, status: response.status })
      const { codes } = yield* decodeDayVolumes(
        yield* Effect.tryPromise(() => response.text())
      )
      yield* folded.add(codes)
      kept.push(date)
    }
    const rows: Array<readonly [Code, number, string]> = []
    for (const [code, baseline] of yield* folded.baselines)
      rows.push([code, baseline.days, yield* encodeCurve(baseline.curve)])
    // Code run inside the transaction stays plain (ADR 0076).
    yield* Effect.sync(() =>
      sql.transaction(() => {
        sql.exec("DELETE FROM volume_baselines")
        for (const row of rows)
          sql.exec("INSERT INTO volume_baselines VALUES (?, ?, ?)", ...row)
      })
    )
    yield* options.setFact(Fact.volumeBaselines, yield* encodeReadDays(kept))
    held.clear()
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
            curve: (yield* Effect.orDie(
              decodeCurve(String(row.curve))
            )) as MinuteVolumes,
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

  // Changes when every baseline's reading may: each minute, and when a read
  // lands.
  const stamp = (epochMs: number) =>
    Effect.map(wibMinuteOf(epochMs), (minute) => `${minute}|${version}`)

  return { load, at, stamp }
})
