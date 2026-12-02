// An archive's cron and when it starts runs, for alchemy.run.ts
// and the admin pages. Free of server imports, so the pages' components can
// word the schedule from it. Each cron fires at set times (UTC), every day, as
// "0 6,13 * * *", or on one day of the week, as "5 18 * * 6".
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

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// The days around now that hold a weekly cron's time before it and after it.
const DAYS_AROUND = Array.from({ length: 15 }, (_, index) => index - 7)

// The cron's times from a week before the UTC day of `now` to a week after it,
// oldest first, so some are before `now` and some after it. Cloudflare counts
// Sunday as 1.
const runsAround = Effect.fnUntraced(function* (cron: string, now: Date) {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate()
  )
  const [minute, , , , weekday] = cron.split(" ")
  const hours = yield* hoursUtc(cron)
  return DAYS_AROUND.map((offset) => today + offset * DAY)
    .filter(
      (day) =>
        weekday === "*" || new Date(day).getUTCDay() + 1 === Number(weekday)
    )
    .flatMap((day) =>
      hours.map((hour) => new Date(day + hour * HOUR + Number(minute) * MINUTE))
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
