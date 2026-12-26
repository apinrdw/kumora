// The inferred broker run (spec apinrdw/kumora#1177, tickets #1179 and
// #1180): `plan`, which lists the built days with a filing to match, newest
// first, then a `match:<day>` step a day, then `summary`. A day is one step, so its trades are
// read once for all its filings and never sent between steps. So are those of
// the day two trading days earlier, when a filing is matched there.
//
// A day whose step fails, its retries spent, is logged, and what it had not
// stored is left unmatched: the next run lists it again. So is one the parse run or a rebuild changes
// while it is matched, as its matches then name the read or build before.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import type { StockCode, WibDate } from "@workspace/relay"
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { Clock, DateTime, Effect, Result } from "effect"

import {
  type BrokerDay,
  earlierDayFit,
  type ExactFit,
  exactMatch,
  matchBroker,
} from "@/domain/inferred-broker"
import { tradingDayBefore } from "@/lib/trading-days"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { failingRun } from "../archive/failing-run.ts"
import { type Run, runError } from "../archive/run.ts"
import {
  type BrokerTotalsDb,
  readBuiltDays,
  readStockTotals,
} from "../broker-totals/db.ts"
import type { HoldingsDb } from "../holdings/db.ts"
import { DayTradesSource } from "./day-trades.ts"
import {
  InferredBrokerResult,
  type InferredBrokerTrigger,
  runningInferredBrokerResult,
} from "./run-result.ts"
import { writeInferredBrokerRun } from "./runs.ts"
import {
  dueDays,
  dueUnits,
  type FiledDay,
  type FiledUnit,
  matchesOf,
} from "./store.ts"

type StepServices = ArchiveDb | BrokerTotalsDb | HoldingsDb | DayTradesSource

// Days one run matches. A usual day brings filings of a few; history's ~200
// built days take about ten runs.
export const DAYS_PER_RUN = 20

// Days one run tries: ten that keep failing don't hold off the older ones.
export const DAYS_TRIED_PER_RUN = 30

const plan = Effect.gen(function* () {
  const built = yield* readBuiltDays
  const builtAt = new Map(built.map((row) => [row.day, row.builtAt]))
  const days = yield* Effect.forEach(
    built,
    Effect.fnUntraced(function* (row): Effect.fn.Return<FiledDay> {
      // Shares settle two trading days after a trade. Counted on IDX's
      // schedule, as the built days have gaps.
      const dayBefore = yield* tradingDayBefore(row.day)
      const earlierDay = dayBefore && (yield* tradingDayBefore(dayBefore))
      return {
        day: row.day,
        builtAt: row.builtAt,
        earlierDay: earlierDay ?? null,
        earlierBuiltAt: (earlierDay && builtAt.get(earlierDay)) ?? null,
      }
    })
  )
  return yield* dueDays(days, DAYS_TRIED_PER_RUN)
})

const codesOf = (units: ReadonlyArray<FiledUnit>) =>
  Effect.sync(() => new Set(units.map(({ code }) => code)))

// Each broker's day in the stocks `units` were filed of, by stock, and when
// `day` was built; undefined unless it is a built day.
const totalsOn = Effect.fnUntraced(function* (
  day: WibDate,
  units: ReadonlyArray<FiledUnit>
) {
  const read = yield* readStockTotals(day, [...(yield* codesOf(units))])
  if (read === undefined) return undefined
  const byCode = new Map<StockCode, Array<BrokerDay>>()
  for (const { code, ...total } of read.totals) {
    const held = byCode.get(code)
    if (held === undefined) byCode.set(code, [total])
    else held.push(total)
  }
  return {
    builtAt: read.builtAt,
    of: (code: StockCode): ReadonlyArray<BrokerDay> => byCode.get(code) ?? [],
  }
})

// Stores what `units` match on the day they were filed on, and hands back the
// ones no broker fits. Nothing when the day is a gap again: it waits for its
// next build, whatever the earlier day holds.
const matchFiledDay = Effect.fnUntraced(function* (
  day: WibDate,
  units: ReadonlyArray<FiledUnit>
) {
  const counts = { named: 0, several: 0 }
  const unfit: Array<FiledUnit> = []
  const totals = yield* totalsOn(day, units)
  if (totals === undefined) return undefined
  // The trades are read after the totals: trades newer than the build they
  // are matched with come with a rebuild, which matches the day again.
  const trades = yield* (yield* DayTradesSource).read(
    day,
    yield* codesOf(units)
  )
  const matches = yield* matchesOf(day, totals.builtAt)
  for (const unit of units) {
    const match = yield* matchBroker(unit, {
      trades: trades.of(unit.code),
      totals: totals.of(unit.code),
    })
    if (match.outcome === "none") unfit.push(unit)
    else {
      counts[match.outcome]++
      yield* matches.add(unit, match)
    }
  }
  yield* matches.store
  return { builtAt: totals.builtAt, counts, unfit }
})

// Stores what `units`, which no broker fits on `day`, match on the day two
// trading days earlier, and counts the named. The totals alone say which, so
// that day's trades are read only for the stocks of those.
const matchEarlierDay = Effect.fnUntraced(function* (
  { day, earlierDay }: FiledDay,
  builtAt: string,
  units: ReadonlyArray<FiledUnit>
) {
  const totals =
    earlierDay === null ? undefined : yield* totalsOn(earlierDay, units)
  const fits = new Map<FiledUnit, ExactFit>()
  if (totals !== undefined)
    for (const unit of units) {
      const fit = yield* earlierDayFit(unit, totals.of(unit.code))
      if (fit !== undefined) fits.set(unit, fit)
    }
  const trades =
    earlierDay === null || fits.size === 0
      ? undefined
      : yield* (yield* DayTradesSource).read(
          earlierDay,
          yield* codesOf([...fits.keys()])
        )
  const matches = yield* matchesOf(day, builtAt, {
    earlierDay,
    earlierBuiltAt: totals?.builtAt ?? null,
  })
  for (const unit of units) {
    const fit = fits.get(unit)
    yield* matches.add(
      unit,
      fit === undefined || trades === undefined
        ? { outcome: "none" }
        : yield* exactMatch(unit, fit, trades.of(unit.code))
    )
  }
  yield* matches.store
  return fits.size
})

// Matches everything filed on `filed` that waits. The filed day's matches are
// stored, and its trades let go, before the earlier day's are read: a step
// holds one day's trades at a time, and a retry goes on from there.
const matchDay = Effect.fnUntraced(function* (filed: FiledDay) {
  const { day } = filed
  const started = yield* Clock.currentTimeMillis
  const units = yield* dueUnits(filed)
  const nothing = { named: 0, namedEarlier: 0, several: 0, none: 0 }
  if (units.length === 0) return nothing
  const onDay = yield* matchFiledDay(day, units)
  if (onDay === undefined) return nothing
  const { builtAt, unfit } = onDay
  const namedEarlier =
    unfit.length === 0 ? 0 : yield* matchEarlierDay(filed, builtAt, unfit)
  const counts = {
    ...onDay.counts,
    namedEarlier,
    none: unfit.length - namedEarlier,
  }
  yield* Effect.logInfo("Inferred brokers matched").pipe(
    Effect.annotateLogs({
      day,
      stocks: (yield* codesOf(units)).size,
      ...counts,
      matchMillis: (yield* Clock.currentTimeMillis) - started,
    })
  )
  return counts
})

type InferredBrokerRun = Run<InferredBrokerTrigger>

// Ends the run's record, and returns it: with `error`, as failed.
const summary = Effect.fnUntraced(function* (
  run: InferredBrokerRun,
  days: Pick<InferredBrokerResult, "daysMatched" | "daysFailed">,
  error?: string
) {
  const result = InferredBrokerResult.make({
    ...(yield* runningInferredBrokerResult(run)),
    ...days,
    finishedAt: DateTime.formatIso(yield* DateTime.now),
    outcome:
      error !== undefined
        ? "failed"
        : days.daysFailed > 0
          ? "partial"
          : "complete",
    error: error === undefined ? null : yield* runError(error),
  })
  yield* writeInferredBrokerRun(result)
  return result
})

export const inferredBrokerRun = Effect.fn("Inferred broker run")(function* (
  steps: WorkflowSteps<StepServices>,
  run: InferredBrokerRun
): Effect.fn.Return<InferredBrokerResult, StepFailed> {
  const counts = { daysMatched: 0, daysFailed: 0 }
  const days = yield* failingRun(steps, steps.do("plan", plan), (message) =>
    summary(run, counts, message)
  )
  for (const filed of days) {
    if (counts.daysMatched === DAYS_PER_RUN) break
    // A busy day is about 120 R2 reads or 24 asks of its object, in turn, and
    // a step reads two at most, well inside its 10 minutes.
    const step = yield* Effect.result(
      steps.do(`match:${filed.day}`, matchDay(filed))
    )
    if (Result.isSuccess(step)) counts.daysMatched++
    else {
      counts.daysFailed++
      yield* Effect.logError("Inferred brokers not matched").pipe(
        Effect.annotateLogs({ day: filed.day, error: step.failure.message })
      )
    }
  }
  const result = yield* steps.do("summary", summary(run, counts))
  yield* Effect.logInfo("Inferred broker run ended").pipe(
    Effect.annotateLogs(counts)
  )
  return result
})
