// A code's volume baseline (spec apinrdw/kumora#974, "Figures"): its mean
// regular-board volume up to each minute of the day over the newest 20
// recorded days it traded on, partial days left out, the denominator of its
// Relative volume. Today's trading-day object folds every code's from the
// days before it (server/market-live/volume-baselines.ts); a recorded day's
// replay can fold one code's the same way.
import {
  MINUTE_MS,
  WIB_UTC_OFFSET_HOURS,
  marketPhases,
  type MarketPhase,
  type RelayGap,
  type StockCode,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

// One day's regular-board lots of a code by WIB minute of the day, ascending,
// only the minutes it traded in.
export type MinuteVolumes = ReadonlyArray<
  readonly [minute: number, lots: number]
>

// The lots a baseline's days traded up to each minute, summed over them: a
// running total, ascending by minute.
export type VolumeCurve = ReadonlyArray<readonly [minute: number, upTo: number]>

// The days a baseline averages, and their curve.
export interface VolumeBaseline {
  readonly days: number
  readonly curve: VolumeCurve
}

export const BASELINE_DAYS = 20
const FEWEST_DAYS = 5

// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
const LOOK_BACK_DAYS = 40

// The days a baseline on `day` reads, of the `recorded` days: the newest
// 40 before it, newest first.
export const earlierDays = (recorded: ReadonlyArray<WibDate>, day: WibDate) =>
  Effect.sync(() =>
    [...new Set(recorded)]
      .filter((date) => date < day)
      .sort()
      .reverse()
      .slice(0, LOOK_BACK_DAYS)
  )

// How much of session 1 or 2 one relay gap covers that makes its day
// partial. Not any gap: most last a few seconds, and nearly every day has
// one.
const PARTIAL_GAP_MS = MINUTE_MS
const SESSIONS: ReadonlySet<MarketPhase> = new Set(["session-1", "session-2"])

// The relay `gaps` of recorded day `date` that make it a partial day: each
// covering a minute or more of session 1, or of session 2, so its volumes
// miss what traded then. A gap still open at the seal runs to the
// session's end.
export const partialDayGaps = Effect.fnUntraced(
  function* (date: WibDate, gaps: ReadonlyArray<RelayGap>) {
    if (gaps.length === 0) return gaps
    const sessions = (yield* marketPhases(date)).filter((phase) =>
      SESSIONS.has(phase.phase)
    )
    return gaps.filter((gap) => {
      const from = DateTime.toEpochMillis(gap.from)
      const to =
        gap.to === undefined ? Infinity : DateTime.toEpochMillis(gap.to)
      return sessions.some(
        (session) =>
          Math.min(to, DateTime.toEpochMillis(session.to)) -
            Math.max(from, DateTime.toEpochMillis(session.from)) >=
          PARTIAL_GAP_MS
      )
    })
  },
  // A day past the baked schedule has no sessions to miss.
  Effect.catchTag("ScheduleYearMissing", () =>
    Effect.succeed<ReadonlyArray<RelayGap>>([])
  )
)

// Whether recorded day `date` is a partial day: one of its relay `gaps`
// makes it one.
// Decision: today's volume baselines fold at most 40 recorded days, once a day
// (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
export const isPartialDay = (date: WibDate, gaps: ReadonlyArray<RelayGap>) =>
  Effect.map(partialDayGaps(date, gaps), (partial) => partial.length > 0)

const DAY_MS = 86_400_000
const WIB_OFFSET_MS = WIB_UTC_OFFSET_HOURS * 3_600_000

// The minute of the WIB day an instant falls in, from 0 at midnight.
export const wibMinuteOf = (epochMs: number) =>
  Effect.sync(() =>
    Math.floor(
      ((((epochMs + WIB_OFFSET_MS) % DAY_MS) + DAY_MS) % DAY_MS) / MINUTE_MS
    )
  )

const MINUTES_A_DAY = DAY_MS / MINUTE_MS

// Folds recorded days, newest first: each code counts a day it traded on
// until it holds 20. `baselines` keeps the codes with at least 5. A code's
// lots are summed by minute of the day in an array of the day's 1,440
// minutes, so the fold holds about 11 KB a code however many days it reads:
// a Map of every code's minutes took over 128 MiB at 900 codes trading every
// minute (day-volumes-memory.test.ts).
export const makeBaselineFold = Effect.sync(() => {
  const held = new Map<StockCode, { days: number; lots: Float64Array }>()
  const add = (day: Iterable<readonly [StockCode, MinuteVolumes]>) =>
    Effect.sync(() => {
      for (const [code, minutes] of day) {
        if (!minutes.some(([, lots]) => lots > 0)) continue
        let sums = held.get(code)
        if (sums === undefined) {
          sums = { days: 0, lots: new Float64Array(MINUTES_A_DAY) }
          held.set(code, sums)
        }
        if (sums.days === BASELINE_DAYS) continue
        sums.days++
        for (const [minute, lots] of minutes) sums.lots[minute] += lots
      }
    })
  const baselineOf = (code: StockCode) =>
    Effect.sync((): VolumeBaseline | undefined => {
      const sums = held.get(code)
      if (sums === undefined || sums.days < FEWEST_DAYS) return undefined
      let total = 0
      const curve: Array<readonly [number, number]> = []
      sums.lots.forEach((each, minute) => {
        if (each === 0) return
        total += each
        curve.push([minute, total])
      })
      return { days: sums.days, curve }
    })
  // Every kept code's baseline, each curve built as it is reached, so a
  // reader that writes each out holds one curve at a time.
  const baselines = Effect.sync(function* () {
    for (const code of held.keys()) {
      const baseline = Effect.runSync(baselineOf(code))
      if (baseline !== undefined) yield [code, baseline] as const
    }
  })
  return { add, baselineOf, baselines }
})

// The baseline's mean lots up to `minute`; none before any of its days
// traded by then.
export const baselineVolumeAt = (baseline: VolumeBaseline, minute: number) =>
  Effect.sync(() => {
    const { curve } = baseline
    let low = 0
    let high = curve.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (curve[middle]![0] <= minute) low = middle + 1
      else high = middle
    }
    const total = low === 0 ? 0 : curve[low - 1]![1]
    return total > 0 ? total / baseline.days : undefined
  })
