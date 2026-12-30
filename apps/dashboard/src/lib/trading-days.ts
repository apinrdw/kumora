// IDX's trading days counted from a date, by the baked schedule.
import { isTradingDay, WibDate } from "@workspace/relay"
import { DateTime, Effect } from "effect"

// The trading day before `day`, none when the schedule doesn't bake its
// year.
export const tradingDayBefore = Effect.fnUntraced(function* (day: WibDate) {
  for (let days = 1; ; days++) {
    const earlier = WibDate.make(
      DateTime.formatIsoDate(
        DateTime.add(DateTime.makeUnsafe(day), { days: -days })
      )
    )
    const trading = yield* isTradingDay(earlier).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
    )
    if (trading === undefined) return undefined
    if (trading) return earlier
  }
})

// The trading day after `day`, a year the schedule doesn't bake counted by
// its weekdays.
export const tradingDayAfter = Effect.fnUntraced(function* (day: WibDate) {
  for (let days = 1; ; days++) {
    const later = DateTime.add(DateTime.makeUnsafe(day), { days })
    const date = WibDate.make(DateTime.formatIsoDate(later))
    const { weekDay } = DateTime.toPartsUtc(later)
    const trading = yield* isTradingDay(date).pipe(
      Effect.catchTag("ScheduleYearMissing", () =>
        Effect.succeed(weekDay >= 1 && weekDay <= 5)
      )
    )
    if (trading) return date
  }
})
