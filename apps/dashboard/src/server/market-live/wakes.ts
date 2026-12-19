// The trading day's alarm duties and when each is next due.
import { DateTime, Effect } from "effect"

import { Fact, type DayStore } from "./day-store.ts"

// Decision: each alarm duty's deadline is a fact in the day's store
// (apps/dashboard/docs/adr/0122-alarm-duty-deadlines-are-stored-facts.md)
//
// A due move runs after a due build, which it waits for.
export const WAKES = ["seal", "build", "move", "conditions"] as const
export type Wake = (typeof WAKES)[number]

const FACT: Record<Wake, string> = {
  seal: Fact.sealWake,
  build: Fact.buildWake,
  move: Fact.moveWake,
  conditions: Fact.conditionsWake,
}

// The duties whose failures back off (`trying`); the conditions check only
// stops and starts.
export type Tried = "seal" | "build" | "move"

const TRIES_FACT: Record<Tried, string> = {
  seal: Fact.sealTries,
  build: Fact.buildTries,
  move: Fact.moveTries,
}
const TRIED = Object.keys(TRIES_FACT) as ReadonlyArray<Tried>

const MAX_RETRY_MINUTES = 6 * 60

// How long a duty waits after its `tries`-th failure in a row.
const retryMinutes = (tries: number) =>
  Math.min(2 ** (tries - 1), MAX_RETRY_MINUTES)

export const makeWakes = Effect.fnUntraced(function* (
  store: Pick<DayStore, "fact" | "setFact">,
  // Wakes the object at `at`, unless it is woken sooner already.
  arm: (at: DateTime.Utc) => Effect.Effect<void>
) {
  const deadlines = new Map<Wake, DateTime.Utc>()
  for (const wake of WAKES) {
    const stored = yield* store.fact(FACT[wake])
    if (stored !== undefined)
      deadlines.set(wake, DateTime.makeUnsafe(Number(stored)))
  }
  // Each duty's tries since one last landed, none while it has none.
  const tries = new Map<Tried, number>()
  for (const wake of TRIED) {
    const stored = yield* store.fact(TRIES_FACT[wake])
    if (stored !== undefined) tries.set(wake, Number(stored))
  }

  const write = Effect.fnUntraced(function* (
    wake: Wake,
    at: DateTime.Utc | undefined
  ) {
    yield* store.setFact(
      FACT[wake],
      at === undefined ? undefined : String(DateTime.toEpochMillis(at))
    )
    if (at === undefined) deadlines.delete(wake)
    else deadlines.set(wake, at)
  })

  // A wake put off to `at`, its tries kept.
  const defer = (wake: Wake, at: DateTime.Utc) =>
    Effect.andThen(write(wake, at), arm(at))

  return {
    deadline: (wake: Wake) => Effect.sync(() => deadlines.get(wake)),
    due: (wake: Wake, now: DateTime.Utc) =>
      Effect.sync(() => {
        const at = deadlines.get(wake)
        return at !== undefined && !DateTime.isLessThan(now, at)
      }),
    // A wake's next deadline, none once its duty is done; its tries start
    // over.
    set: Effect.fnUntraced(function* (
      wake: Wake,
      at: DateTime.Utc | undefined
    ) {
      if (wake !== "conditions" && tries.has(wake)) {
        yield* store.setFact(TRIES_FACT[wake], undefined)
        tries.delete(wake)
      }
      yield* at === undefined ? write(wake, at) : defer(wake, at)
    }),
    defer,
    // A duty's failed tries since it last landed.
    tries: (wake: Tried) => Effect.sync(() => tries.get(wake) ?? 0),
    // A due duty about to run: its next try stored as if this one fails,
    // twice as far off as the last, until `set` says it landed. Not armed
    // here, as a duty that lands sets its own; the alarm arms the earliest
    // deadline once its duties ran, and so does Cloudflare's run of an alarm
    // that failed.
    // Decision: a duty's next try is stored before it runs, doubling to 6 hours
    // (apps/dashboard/docs/adr/0181-an-alarm-duty-s-next-try-is-stored-before-it-runs.md)
    trying: Effect.fnUntraced(function* (wake: Tried, now: DateTime.Utc) {
      const count = (tries.get(wake) ?? 0) + 1
      const at = DateTime.add(now, { minutes: retryMinutes(count) })
      // Held before it is stored: a try whose write fails still waits.
      tries.set(wake, count)
      deadlines.set(wake, at)
      yield* store.setFact(TRIES_FACT[wake], String(count))
      yield* write(wake, at)
    }),
    // A wake with no deadline stored, as a day stored before deadlines were
    // leaves it, takes `first` from the day's facts, stored at once.
    restore: (wake: Wake, first: Effect.Effect<DateTime.Utc | undefined>) =>
      deadlines.has(wake)
        ? Effect.void
        : Effect.flatMap(first, (at) =>
            at === undefined ? Effect.void : write(wake, at)
          ),
    // Arms the alarm for the earliest deadline.
    armEarliest: Effect.suspend(() => {
      let earliest: DateTime.Utc | undefined
      for (const at of deadlines.values())
        if (earliest === undefined || DateTime.isLessThan(at, earliest))
          earliest = at
      return earliest === undefined ? Effect.void : arm(earliest)
    }),
  }
})
