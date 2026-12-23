// How a disclosure parse run plans, newest first: the register-report and
// ownership-change parse runs list a month of their category's disclosures
// not yet read a step, back to their first day, until more wait than a run
// reads.
import { WibDate, wibDateAt } from "@workspace/relay"
import type { WorkflowSteps } from "@workspace/server"
import { DateTime, Effect } from "effect"

// The first day of `day`'s month, through `day`.
const monthTo = Effect.fnUntraced(function* (day: WibDate) {
  return { from: WibDate.make(`${day.slice(0, 7)}-01`), through: day }
})

// The day before the month `day` is in.
const beforeMonth = Effect.fnUntraced(function* (day: WibDate) {
  return WibDate.make(
    DateTime.formatIsoDate(
      DateTime.subtract(
        DateTime.makeUnsafe(`${day.slice(0, 7)}-01T00:00:00Z`),
        { days: 1 }
      )
    )
  )
})

// What `waitingOf` lists of each month from `startedAt`'s back to
// `firstDay`, a `plan:<YYYY-MM>` step each, newest first: the first `max`,
// and whether more wait. `waitingOf` lists a month's newest first, and at
// most `max` + 1.
export const planByMonth = Effect.fnUntraced(function* <A, E, R>(
  steps: WorkflowSteps<R>,
  startedAt: Date,
  firstDay: WibDate,
  max: number,
  waitingOf: (
    from: WibDate,
    through: WibDate
  ) => Effect.Effect<ReadonlyArray<A>, E, R>
) {
  const waiting: Array<A> = []
  let day = yield* wibDateAt(DateTime.fromDateUnsafe(startedAt))
  while (day >= firstDay && waiting.length <= max) {
    const { from, through } = yield* monthTo(day)
    waiting.push(
      ...(yield* steps.do(`plan:${day.slice(0, 7)}`, waitingOf(from, through)))
    )
    day = yield* beforeMonth(day)
  }
  return { waiting: waiting.slice(0, max), more: waiting.length > max }
})
