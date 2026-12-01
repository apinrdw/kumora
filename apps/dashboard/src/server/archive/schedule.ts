// An archive's daily cron and when it starts runs, for alchemy.run.ts
// and the admin pages. Free of server imports, so the pages' components can
// word the schedule from it. Each archive's cron fires on the hour, every
// day, as "0 6,13 * * *" (UTC).
import { WIB_UTC_OFFSET_HOURS, wibDateAt } from "@workspace/relay"
import { DateTime, Effect } from "effect"

// The cron's hour field, as "6,13".
const hoursUtc = Effect.fnUntraced(function* (cron: string) {
  return (cron.split(" ")[1] ?? "").split(",").map(Number)
})

// "13:00 and 20:00 WIB"
export const timesWib = Effect.fnUntraced(function* (cron: string) {
  return `${(yield* hoursUtc(cron))
    .map(
      (hour) =>
        `${String((hour + WIB_UTC_OFFSET_HOURS) % 24).padStart(2, "0")}:00`
    )
    .join(" and ")} WIB`
})

const HOUR = 60 * 60 * 1000

// The cron's times on the UTC day of `now`, the day before and the day after,
// oldest first: every cron fires each day, so some are before `now` and some
// after it.
const runsAround = Effect.fnUntraced(function* (cron: string, now: Date) {
  const day = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  )
  const hours = yield* hoursUtc(cron)
  return [-24, 0, 24].flatMap((offset) =>
    hours.map((hour) => new Date(day + (offset + hour) * HOUR))
  )
})

export const nextRunOf = Effect.fnUntraced(function* (cron: string, now: Date) {
  const runs = yield* runsAround(cron, now)
  return yield* Effect.orDie(
    Effect.fromNullishOr(runs.find((run) => run > now))
  )
})

// The cron's last time at or before `now`.
export const previousRunOf = Effect.fnUntraced(function* (
  cron: string,
  now: Date
) {
  const runs = yield* runsAround(cron, now)
  return yield* Effect.orDie(
    Effect.fromNullishOr(runs.filter((run) => run <= now).at(-1))
  )
})

// The cron's times after `now` on the WIB day of `now`, oldest first.
export const runsLeftToday = Effect.fnUntraced(function* (
  cron: string,
  now: Date
) {
  const dateOf = (date: Date) => wibDateAt(DateTime.makeUnsafe(date))
  const today = yield* dateOf(now)
  const runs = yield* runsAround(cron, now)
  return yield* Effect.filter(
    runs.filter((run) => run > now),
    (run) => Effect.map(dateOf(run), (date) => date === today)
  )
})
