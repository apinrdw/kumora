// The History walk (spec apinrdw/kumora#244, "The extension: the History
// walk"): once the newest closed day and the older days' gaps are done,
// Stockbit's walk of the days before the extension was installed, oldest
// first, up to the days already walked.
import { WibDate } from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import { weekdayAfter, weekdayBefore } from "./hours.ts"
import {
  checkDay,
  type BrokerCodesProgress,
  type CatchUpWalk,
  type DayWalk,
  type IncompleteDaysStore,
  type PauseCause,
} from "./run-queue.ts"

// The oldest day Stockbit served on 2026-12-17, as the owner saw it. Its
// oldest days drop off one by one, so a walk that starts here steps over the
// ones already gone, each an empty day.
// Decision: the History walk goes oldest first, as Stockbit drops its oldest days
// (apps/extension/docs/adr/0030-the-history-walk-goes-oldest-first.md)
export const FIRST_HISTORY_DAY = WibDate.make("2025-10-01")

// Production's History walk position, kept across restarts (settings.ts).
export const HistoryPosition = Schema.Struct({
  // Every day from this one on is done: the older days' walk and, up to
  // extension 0.0.75, a History walk that went newest first reached it.
  oldest: WibDate,
  // The newest day done of those before `oldest`, walked oldest first; none
  // until the first is.
  filled: Schema.optionalKey(WibDate),
  // Whether `filled` met `oldest`.
  ended: Schema.Boolean,
})
export type HistoryPosition = typeof HistoryPosition.Type

export interface HistoryStore {
  readonly load: Effect.Effect<Option.Option<HistoryPosition>>
  readonly save: (position: HistoryPosition) => Effect.Effect<void>
}

// One end of the extra target's catch-up: the last History day it caught up.
export interface HistoryCatchUpStore {
  readonly load: Effect.Effect<Option.Option<WibDate>>
  readonly save: (day: WibDate) => Effect.Effect<void>
}

export const makeHistoryWalk = Effect.fnUntraced(function* (options: {
  // Production's walk of a day: Stockbit's gap walk, which answers a
  // complete day from its status alone, walks a day with nothing held
  // whole, and gives up a day with no rows without posting.
  readonly walk: DayWalk
  readonly store: HistoryStore
  readonly incompleteDays: IncompleteDaysStore
  // The extra target's catch-up of a day (extra-target.ts).
  readonly catchUp: CatchUpWalk
  // Its position in the days from `oldest` on, walked newest first, and in
  // the days up to `filled`, walked oldest first.
  readonly catchUpStore: HistoryCatchUpStore
  readonly catchUpFilledStore: HistoryCatchUpStore
  readonly report: (progress: BrokerCodesProgress) => Effect.Effect<void>
}) {
  // A lost position starts again from the first day, up to the newest closed
  // day. The gap walk answers each complete day from one status GET, and asks
  // Stockbit again about each empty one. See apinrdw/kumora#244, "Position".
  const walk = Effect.fnUntraced(function* (newest: WibDate) {
    const kept = yield* options.store.load
    if (Option.isSome(kept) && kept.value.ended)
      return Option.none<PauseCause>()
    const { oldest, filled } = Option.getOrElse(kept, (): HistoryPosition => ({
      oldest: newest,
      ended: false,
    }))
    let position: HistoryPosition = {
      oldest,
      ...(filled === undefined ? {} : { filled }),
      ended: false,
    }
    let day =
      filled === undefined ? FIRST_HISTORY_DAY : yield* weekdayAfter(filled)
    const checked = yield* options.incompleteDays.checked
    while (day < oldest) {
      // A checked day had its one gap walk, so History makes no call for
      // it. A lost position ends on days the older days' walk may have
      // checked this same run.
      // Decision: a gap walk checks an older day once
      // (apps/extension/docs/adr/0029-a-gap-walk-checks-an-older-day-once.md)
      if (!checked.includes(day)) {
        yield* options.report({
          state: "walking",
          walk: "history",
          day,
          feed: options.walk.feed,
        })
        const result = yield* options.walk.walk(day)
        if (result._tag === "stopped") return Option.some(result.cause)
        // A day the walk leaves incomplete had its gap walk already: the
        // History walk is Stockbit's gap walk, on a later evening than the
        // day's own. It is checked at once, never listed.
        // Decision: a gap walk checks an older day once
        // (apps/extension/docs/adr/0029-a-gap-walk-checks-an-older-day-once.md)
        if (result._tag === "unserved" && result.reason === "incomplete")
          yield* checkDay(options.incompleteDays, day)
      }
      position = { oldest, filled: day, ended: false }
      yield* options.store.save(position)
      day = yield* weekdayAfter(day)
    }
    yield* options.store.save({ ...position, ended: true })
    return Option.none<PauseCause>()
  })

  // The extra target follows Production's History walk, never past it: up to
  // the day Production filled, which Stockbit drops first, then from the
  // weekday before the newest closed day back to Production's `oldest`, each
  // day from its own status. Production's walk alone knows a day is untraded,
  // and asked nothing more of Stockbit. See apinrdw/kumora#244, "Targets".
  // It skips `caughtUp`, the older days the extra target's gaps catch-up
  // walked this run, a day checked in it among them. A day History checked
  // is never among them, so this walk is its catch-up.
  const catchUp = Effect.fnUntraced(function* (
    newest: WibDate,
    caughtUp: ReadonlyArray<WibDate>
  ) {
    const reached = yield* options.store.load
    if (Option.isNone(reached)) return
    const { oldest, filled } = reached.value
    // Whether the extra target is done with `day`, its position then kept.
    const done = Effect.fnUntraced(function* (
      day: WibDate,
      store: HistoryCatchUpStore
    ) {
      if (!caughtUp.includes(day)) {
        const result = yield* options.catchUp.walk(day)
        if (result._tag === "stopped") return false
      }
      yield* store.save(day)
      return true
    })
    if (filled !== undefined) {
      const kept = yield* options.catchUpFilledStore.load
      let day = Option.isNone(kept)
        ? FIRST_HISTORY_DAY
        : yield* weekdayAfter(kept.value)
      while (day <= filled) {
        if (!(yield* done(day, options.catchUpFilledStore))) return
        day = yield* weekdayAfter(day)
      }
    }
    const kept = yield* options.catchUpStore.load
    let day = yield* weekdayBefore(Option.getOrElse(kept, () => newest))
    while (day >= oldest) {
      if (!(yield* done(day, options.catchUpStore))) return
      day = yield* weekdayBefore(day)
    }
  })

  return { walk, catchUp }
})
