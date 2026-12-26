// KSEI moves (GLOSSARY.md) and the ownership-change reports that account for
// them (spec apinrdw/kumora#1171, "Matching"). Pure: the read is
// server/ownership-changes/ksei-moves.ts.
import { isTradingDay, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { shiftDay } from "../lib/broker-inventory.ts"

// A holder's line of one day in KSEI's above-5% record, shares exact. A
// Transfer is none: its total is unchanged.
export interface KseiLine {
  readonly day: WibDate
  readonly holderKey: string
  readonly move: "new" | "up" | "down" | "off list"
  // Against the trading day before; New's its whole holding, Off list's its
  // whole last one out.
  readonly change: number
  // % × 100, the day before's and the day's; null off the list.
  readonly stakeBefore: number | null
  readonly stakeNow: number | null
  // Its shares that day; null off the list.
  readonly held: number | null
}

// A line that is a KSEI move: not a stock split or the like, which changes
// the shares by over 1% and leaves the percentage as it was. No trade does
// that at 5% or more.
export const isKseiMove = (line: KseiLine) =>
  Effect.sync(() => {
    if (line.held === null || line.stakeBefore !== line.stakeNow) return true
    return Math.abs(line.change) <= (line.held - line.change) / 100
  })

// A holder's report in an ownership change, as filed.
export interface FiledTrades {
  readonly holderKey: string
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  readonly transactions: ReadonlyArray<{
    readonly kind: "buy" | "sell" | "other"
    readonly shares: number | null
    readonly date: string | null
  }>
}

// The most trading days KSEI's record follows a transaction by: most settle
// two after.
const MOST_LAG = 3

// The days a transaction can fall on for KSEI's record to show it on `day`;
// none past the baked schedule, where the lag can't be judged.
const transactionDays = Effect.fnUntraced(
  function* (day: WibDate) {
    const days = [day]
    let before = day
    for (let lag = 0; lag < MOST_LAG;) {
      before = yield* shiftDay(before, { days: -1 })
      days.push(before)
      if (yield* isTradingDay(before)) lag += 1
    }
    return days
  },
  Effect.catchTag("ScheduleYearMissing", () =>
    Effect.succeed<Array<WibDate>>([])
  )
)

// `moves` by holder key and each transaction day they can show.
const byTransactionDay = Effect.fnUntraced(function* <M extends KseiLine>(
  moves: ReadonlyArray<M>
) {
  const covered = new Map<WibDate, ReadonlyArray<WibDate>>()
  const found = new Map<string, Array<M>>()
  for (const move of moves) {
    const days = covered.get(move.day) ?? (yield* transactionDays(move.day))
    covered.set(move.day, days)
    for (const day of days) {
      const key = `${day} ${move.holderKey}`
      const held = found.get(key)
      if (held === undefined) found.set(key, [move])
      else held.push(move)
    }
  }
  return found
})

const isRealDay = Schema.is(WibDate)

// A report's transaction days, each with its buys less its sells, or
// undefined on a day it states neither. A transaction without a real day is
// left out, and one that states no shares counts only its day.
const netByDay = (report: FiledTrades) =>
  Effect.sync(() => {
    const days = new Map<string, number | undefined>()
    for (const { kind, shares, date } of report.transactions) {
      if (date === null || !isRealDay(date)) continue
      const net = days.get(date)
      days.set(
        date,
        kind === "other" || shares === null
          ? net
          : (net ?? 0) + (kind === "buy" ? shares : -shares)
      )
    }
    return days
  })

const sum = (each: ReadonlyArray<number>) =>
  Effect.succeed(each.reduce((total, n) => total + n, 0))

// How a report accounts for its holder's moves: `moves`, all it accounts for;
// `byDay`, for each of its transaction days, those the day alone agrees with;
// `whole`, whether its whole total agrees with theirs, which so tells nothing
// of which day is whose.
export interface Accounting<M> {
  readonly moves: ReadonlyArray<M>
  readonly byDay: ReadonlyMap<string, ReadonlyArray<M>>
  readonly whole: boolean
}

// The moves of `report`'s holder it accounts for, `showing` those that a
// transaction day of its can show. Shares agree exactly or not at all:
// - a move's with one day's buys less sells;
// - a New move's with the holding the report ends at, an Off list move's with
//   the one it starts from: KSEI doesn't list the other side, so the move's
//   change is the whole holding, no trade;
// - all the moves' its trades can show with all its buys less sells. One that
//   comes to 0 agrees with nothing: moves that cancel out would match any.
const accountedBy = Effect.fnUntraced(function* <M extends KseiLine>(
  report: FiledTrades,
  showing: (day: string) => ReadonlyArray<M>
) {
  const days = [...(yield* netByDay(report))]
  const byDay = new Map(
    days.map(([day, net]) => [
      day,
      showing(day).filter(
        ({ move, change }) =>
          change === net ||
          (move === "new" && change === report.sharesAfter) ||
          (move === "off list" && -change === report.sharesBefore)
      ),
    ])
  )
  const traded = new Set(
    days.flatMap(([day, net]) => (net === undefined ? [] : showing(day)))
  )
  const bought = yield* sum(days.map(([, net]) => net ?? 0))
  const moved = yield* sum([...traded].map(({ change }) => change))
  const whole = bought !== 0 && moved === bought
  return {
    moves: [
      ...new Set([...[...byDay.values()].flat(), ...(whole ? traded : [])]),
    ],
    byDay,
    whole,
  } satisfies Accounting<M>
})

// The moves of its holder each of a stock's `reports` accounts for, whatever
// other reports account for them too; a report that accounts for none isn't
// in it. `moves` are the stock's KSEI moves, so one in no report's is a move
// nobody filed.
export const accountedMoves = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(moves: ReadonlyArray<M>, reports: ReadonlyArray<R>) {
  const shown = yield* byTransactionDay(moves)
  const accounted = new Map<R, Accounting<M>>()
  for (const report of reports) {
    const accounting = yield* accountedBy(
      report,
      (day) => shown.get(`${day} ${report.holderKey}`) ?? []
    )
    if (accounting.moves.length > 0) accounted.set(report, accounting)
  }
  return accounted as ReadonlyMap<R, Accounting<M>>
})

// The `moves` none of the reports in `accounted` accounts for. `unreadThrough`
// holds, by holder key, the day the newest of a holder's reports left unread
// was published: a move one of those could account for is left out too, since
// listed, a filed trade could show twice.
export const unfiledMoves = Effect.fnUntraced(function* <M extends KseiLine>(
  moves: ReadonlyArray<M>,
  accounted: Iterable<ReadonlyArray<M>>,
  unreadThrough: ReadonlyMap<string, WibDate>
) {
  const filed = new Set([...accounted].flat())
  const unfiled = moves.filter((move) => !filed.has(move))
  return yield* Effect.filter(unfiled, ({ day, holderKey }) => {
    const through = unreadThrough.get(holderKey)
    return through === undefined
      ? Effect.succeed(true)
      : Effect.map(
          transactionDays(day),
          (days) => (days.at(-1) ?? day) > through
        )
  })
})
