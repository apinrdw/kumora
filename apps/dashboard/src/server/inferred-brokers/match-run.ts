// The inferred broker run (spec apinrdw/kumora#1177, ticket #1179): `plan`,
// which lists the built days with a filing to match, newest first, then a
// `match:<day>` step a day. A day is one step, so its trades are read once
// for all its filings and never sent between steps.
//
// A day whose step fails, its retries spent, is logged and left unmatched:
// the next run lists it again. So is one the parse run or a rebuild changes
// while it is matched, as its matches then name the read or build before.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import type { StepFailed, WorkflowSteps } from "@workspace/server"
import { Clock, Effect, Result } from "effect"

import { type BrokerDay, matchBroker } from "@/domain/inferred-broker"

import {
  type BrokerTotalsDb,
  readBuiltDays,
  readStockTotals,
} from "../broker-totals/db.ts"
import type { HoldingsDb } from "../holdings/db.ts"
import { DayTradesSource } from "./day-trades.ts"
import { type BuiltDay, dueDays, dueUnits, matchesOf } from "./store.ts"

type StepServices = BrokerTotalsDb | HoldingsDb | DayTradesSource

// Days one run matches. A usual day brings filings of a few; history's ~200
// built days take about ten runs.
export const DAYS_PER_RUN = 20

// Days one run tries: ten that keep failing don't hold off the older ones.
export const DAYS_TRIED_PER_RUN = 30

const plan = Effect.gen(function* () {
  const built = yield* readBuiltDays
  return yield* dueDays(built, DAYS_TRIED_PER_RUN)
})

// Matches everything filed on `built` that waits, and what it came to.
// Nothing when the day is a gap again: it waits for its next build.
const matchDay = Effect.fnUntraced(function* (built: BuiltDay) {
  const { day } = built
  const started = yield* Clock.currentTimeMillis
  const units = yield* dueUnits(built)
  const codes = new Set(units.map(({ code }) => code))
  const read = yield* readStockTotals(day, [...codes])
  const counts = { named: 0, several: 0, none: 0 }
  if (read === undefined || units.length === 0) return counts
  const totals = new Map<string, Array<BrokerDay>>()
  for (const { code, ...total } of read.totals) {
    const held = totals.get(code)
    if (held === undefined) totals.set(code, [total])
    else held.push(total)
  }
  // The trades are read after the totals: trades newer than the build they
  // are matched with come with a rebuild, which matches the day again.
  const trades = yield* (yield* DayTradesSource).read(day, codes)
  const matches = yield* matchesOf(day, read.builtAt)
  for (const unit of units) {
    const match = yield* matchBroker(unit, {
      trades: trades.of(unit.code),
      totals: totals.get(unit.code) ?? [],
    })
    counts[match.outcome]++
    yield* matches.add(unit, match)
  }
  yield* matches.store
  yield* Effect.logInfo("Inferred brokers matched").pipe(
    Effect.annotateLogs({
      day,
      stocks: codes.size,
      ...counts,
      matchMillis: (yield* Clock.currentTimeMillis) - started,
    })
  )
  return counts
})

export const inferredBrokerRun = Effect.fn("Inferred broker run")(function* (
  steps: WorkflowSteps<StepServices>
): Effect.fn.Return<
  { readonly matched: number; readonly failed: number },
  StepFailed
> {
  const days = yield* steps.do("plan", plan)
  const run = { matched: 0, failed: 0 }
  for (const built of days) {
    if (run.matched === DAYS_PER_RUN) break
    // A busy day is about 120 R2 reads or 24 asks of its object, in turn,
    // well inside a step's 10 minutes.
    const step = yield* Effect.result(
      steps.do(`match:${built.day}`, matchDay(built))
    )
    if (Result.isSuccess(step)) run.matched++
    else {
      run.failed++
      yield* Effect.logError("Inferred brokers not matched").pipe(
        Effect.annotateLogs({ day: built.day, error: step.failure.message })
      )
    }
  }
  yield* Effect.logInfo("Inferred broker run ended").pipe(
    Effect.annotateLogs({
      matchedDays: run.matched,
      failedDays: run.failed,
    })
  )
  return run
})
