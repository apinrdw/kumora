// KSEI moves (GLOSSARY.md) and the ownership-change reports that account for
// them (spec apinrdw/kumora#1171, "Matching"). Pure: the read is
// server/ownership-changes/ksei-moves.ts.
import { isTradingDay, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { shiftDay } from "../lib/broker-inventory.ts"
import { groupBy } from "../lib/group-by.ts"
import type { HolderKey } from "./holdings.ts"

// What the holder did, as its Daily holders line says.
export const KseiMoveKind = Schema.Literals(["new", "up", "down", "off list"])

// A holder's line of one day in KSEI's above-5% record, shares exact. A
// Transfer is none: its total is unchanged.
export interface KseiLine {
  readonly day: WibDate
  // Undefined for a name of no word a holder key keeps, which no filing has.
  readonly holderKey: HolderKey | undefined
  readonly move: typeof KseiMoveKind.Type
  // Against the trading day before; New's its whole holding, Off list's its
  // whole last one out.
  readonly change: number
  // % × 100, the day before's and the day's; null off the list.
  readonly stakeBefore: number | null
  readonly stakeNow: number | null
  // Its shares that day, or those of another holder of its name and
  // percentage, which are within 0.2% of its own; null off the list.
  readonly heldAbout: number | null
}

// A line that is a KSEI move: not a stock split or the like, which changes
// the shares by over 1% and leaves the percentage as it was. No trade does
// that at 5% or more.
export const isKseiMove = (line: KseiLine) =>
  Effect.sync(() => {
    const { change, heldAbout, stakeBefore, stakeNow } = line
    if (heldAbout === null || stakeBefore !== stakeNow) return true
    return Math.abs(change) <= (heldAbout - change) / 100
  })

// A holder's report in an ownership change, as filed, null what it doesn't
// state.
export interface FiledTrades {
  readonly holderKey: HolderKey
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

// One holder key's moves on one KSEI day.
export interface KseiDay<M> {
  readonly day: WibDate
  readonly moves: ReadonlyArray<M>
  readonly byChange: ReadonlyMap<number, ReadonlyArray<M>>
  // All their changes, summed.
  readonly change: number
}

// The KSEI days that can show what `holderKey` did on `day`, the earliest
// first.
type Showing<M> = (
  holderKey: HolderKey,
  day: WibDate
) => ReadonlyArray<KseiDay<M>>

const showingOf = Effect.fnUntraced(function* <M extends KseiLine>(
  moves: ReadonlyArray<M>
) {
  const shown = new Map<string, Array<KseiDay<M>>>()
  const days = yield* groupBy(moves, ({ day }) => day)
  for (const day of [...days.keys()].sort()) {
    const transacted = yield* transactionDays(day)
    const holders = yield* groupBy(
      days.get(day) ?? [],
      (move) => move.holderKey
    )
    for (const [holderKey, own] of holders) {
      if (holderKey === undefined) continue
      const kseiDay = {
        day,
        moves: own,
        byChange: yield* groupBy(own, ({ change }) => change),
        change: own.reduce((sum, { change }) => sum + change, 0),
      }
      for (const at of transacted) {
        const key = `${at} ${holderKey}`
        shown.set(key, [...(shown.get(key) ?? []), kseiDay])
      }
    }
  }
  const showing: Showing<M> = (holderKey, day) =>
    shown.get(`${day} ${holderKey}`) ?? []
  return showing
})

const isRealDay = Schema.is(WibDate)

// A report by its days. What it doesn't state is NaN, which equals nothing:
// no move agrees with a net or a sum it is part of.
interface Stated<R> {
  readonly report: R
  // Every day of a transaction, the earliest first.
  readonly days: ReadonlyArray<WibDate>
  // The buys less the sells of each day with either.
  readonly nets: ReadonlyMap<WibDate, number>
}

const statedOf = <R extends FiledTrades>(report: R) =>
  Effect.sync((): Stated<R> => {
    const days = new Set<WibDate>()
    const nets = new Map<WibDate, number>()
    // A buy or sell without a usable day can be any day's.
    const undated = report.transactions.some(
      ({ kind, date }) => kind !== "other" && !isRealDay(date)
    )
    for (const { kind, shares, date } of report.transactions) {
      if (!isRealDay(date)) continue
      days.add(date)
      if (kind === "other") continue
      const bought = kind === "buy" ? (shares ?? NaN) : -(shares ?? NaN)
      nets.set(date, (nets.get(date) ?? (undated ? NaN : 0)) + bought)
    }
    return { report, days: [...days].sort(), nets }
  })

// What KSEI's record has of a report: the moves of its trades and holdings,
// and the days whose every move its trades sum to.
export interface Accounted<M> {
  readonly moves: ReadonlySet<M>
  readonly days: ReadonlySet<KseiDay<M>>
}

// A claim is one trade, a day's buys less sells, or one holding, the shares
// before or after, as filed, however many reports state it. It has one move at
// most: the earliest that agrees with it and that no other claim has. Where
// others have them all it shares the earliest: KSEI's record still agrees with
// it, and no other move is left out of the list for it.
const makeClaims = <M extends KseiLine>() =>
  Effect.sync(() => {
    const has = new Map<string, M | undefined>()
    const into = new Map<string, M>()
    const taken = new Set<M>()
    // `agreeing` gives the earliest first. Given `standing`, only a move of
    // its is taken.
    const take = (
      claim: string,
      agreeing: () => ReadonlyArray<M>,
      standing: Accounted<M> | undefined
    ) => {
      if (has.has(claim)) return has.get(claim)
      const holding = into.get(claim)
      const moves = agreeing().filter(
        ({ day }) => holding === undefined || day < holding.day
      )
      const move =
        standing === undefined
          ? (moves.find((each) => !taken.has(each)) ?? holding ?? moves[0])
          : (moves.find(
              (each) =>
                standing.moves.has(each) ||
                [...standing.days].some(({ day }) => day === each.day)
            ) ?? holding)
      has.set(claim, move)
      if (move !== undefined) taken.add(move)
      return move
    }
    // `claim` can be part of the holding `move` shows: its move is then that
    // one, unless an earlier one agrees with it, which it made before.
    const partOf = (claim: string, move: M) => {
      const holding = into.get(claim)
      if (holding === undefined || move.day < holding.day) into.set(claim, move)
    }
    return { take, partOf, taken: taken as ReadonlySet<M> }
  })
type Claims<M extends KseiLine> = Effect.Success<
  ReturnType<typeof makeClaims<M>>
>

// A report's trades whose shares are known.
const tradesOf = ({ report: { holderKey }, nets }: Stated<FiledTrades>) =>
  Effect.sync(() =>
    [...nets]
      .filter(([, net]) => !Number.isNaN(net))
      .map(([day, net]) => ({
        holderKey,
        day,
        net,
        claim: `trade ${day} ${net} ${holderKey}`,
      }))
  )

// The moves of `stated`'s holdings: the New move with the one it ends at and
// the Off list move with the one it starts from. KSEI doesn't list the other
// side, so such a move's change is the whole holding, no trade. The trades it
// can show can be part of that holding.
const holdingMoves = Effect.fnUntraced(function* <M extends KseiLine>(
  stated: Stated<FiledTrades>,
  showing: Showing<M>,
  { take, partOf }: Claims<M>,
  standing: Accounted<M> | undefined
) {
  const { report, days } = stated
  const { holderKey, sharesBefore, sharesAfter } = report
  const found: Array<M> = []
  for (const [kind, change] of [
    ["new", sharesAfter ?? NaN],
    ["off list", -(sharesBefore ?? NaN)],
  ] as const) {
    const move = take(
      `${kind} ${change} ${days.join()} ${holderKey}`,
      () =>
        days
          .flatMap((day) => showing(holderKey, day))
          .flatMap(({ byChange }) => byChange.get(change) ?? [])
          .filter((each) => each.move === kind),
      standing
    )
    if (move === undefined) continue
    found.push(move)
    for (const { day, claim } of yield* tradesOf(stated))
      if (showing(holderKey, day).some((each) => each.day === move.day))
        partOf(claim, move)
  }
  return found
})

// The KSEI days that can show `stated`'s trades, where all the holder's moves
// on them come to all its buys less sells. One that comes to 0 agrees with
// none: moves that cancel out would match any. Given `standing`, only where
// every one of them is its too.
const summedDays = <M>(
  { report, nets }: Stated<FiledTrades>,
  showing: Showing<M>,
  standing: Accounted<M> | undefined
) =>
  Effect.sync((): ReadonlySet<KseiDay<M>> => {
    const days = new Set(
      [...nets.keys()].flatMap((day) => showing(report.holderKey, day))
    )
    let bought = 0
    for (const net of nets.values()) bought += net
    let moved = 0
    for (const { change } of days) moved += change
    const agrees =
      bought !== 0 &&
      moved === bought &&
      (standing === undefined ||
        [...days].every(
          (day) =>
            standing.days.has(day) ||
            (day.moves.length <= standing.moves.size &&
              day.moves.every((move) => standing.moves.has(move)))
        ))
    return agrees ? days : new Set()
  })

// What each of `reports` accounts for, matched together: their holdings, then
// their trades, then the sum of a report with a trade that has no move: where
// each has its own, the other moves of its days are no part of it.
// `standingOf` gives what the report that
// stands for one accounts for. One that accounts for nothing is left out.
const accountTogether = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  reports: ReadonlyArray<Stated<R>>,
  showing: Showing<M>,
  claims: Claims<M>,
  standingOf: (report: R) => Accounted<M> | undefined
) {
  const own = yield* Effect.forEach(
    reports,
    Effect.fnUntraced(function* (stated) {
      const standing = standingOf(stated.report)
      const held = yield* holdingMoves(stated, showing, claims, standing)
      return { stated, standing, moves: new Set(held) }
    })
  )
  const trades = (yield* Effect.forEach(own, (each) =>
    Effect.map(tradesOf(each.stated), (traded) =>
      traded.map((trade) => ({ ...each, ...trade }))
    )
  )).flat()
  // By their day, the earliest first: a later trade of the same size can be
  // shown until as late a day or later, so none is left without a move that
  // another order would give it.
  trades.sort((a, b) => a.day.localeCompare(b.day))
  const unmatched = new Set<Stated<R>>()
  for (const {
    stated,
    holderKey,
    day,
    net,
    claim,
    standing,
    moves,
  } of trades) {
    const move = claims.take(
      claim,
      () =>
        showing(holderKey, day).flatMap(
          ({ byChange }) => byChange.get(net) ?? []
        ),
      standing
    )
    if (move !== undefined) moves.add(move)
    // A day that bought as much as it sold has no move to find.
    else if (net !== 0) unmatched.add(stated)
  }
  const accounted = yield* Effect.forEach(own, ({ stated, standing, moves }) =>
    Effect.map(
      unmatched.has(stated)
        ? summedDays(stated, showing, standing)
        : Effect.succeed<ReadonlySet<KseiDay<M>>>(new Set()),
      (days) => [stated.report, { moves, days }] as const
    )
  )
  return accounted.filter(([, { moves, days }]) => moves.size + days.size > 0)
})

// The moves each of a stock's `reports` accounts for, and `filed`, those any
// does; a report that accounts for none isn't in `byReport`. `moves` are the
// stock's KSEI moves, so one not in `filed` is a move nobody filed. Shares
// agree exactly or not at all, on a KSEI day that can show the transaction:
// - one day's buys less sells with one move's change;
// - the holding after or before with a New or an Off list move's;
// - all its buys less sells with all the moves its trades can show, where one
//   of those trades has no move of its own.
//
// `replaced` gives the later report that states one again
// (replaced-reports.ts). The two are one filing, so the earlier accounts only
// for moves of the one that stands for it, where its own figures agree with
// them, unless that one has none.
//
// What it returns grows with the moves and with the transactions, not with
// one times the other: a sum names its KSEI days, which reports share, not
// their moves.
export const accountedMoves = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  moves: ReadonlyArray<M>,
  reports: ReadonlyArray<R>,
  replaced: ReadonlyMap<R, R>
) {
  const showing = yield* showingOf(moves)
  const claims = yield* makeClaims<M>()
  const stated = (yield* Effect.forEach(reports, statedOf)).sort((a, b) =>
    (a.days[0] ?? "").localeCompare(b.days[0] ?? "")
  )
  const standing = new Map(
    yield* accountTogether(
      stated.filter(({ report }) => !replaced.has(report)),
      showing,
      claims,
      () => undefined
    )
  )
  const earlier = yield* accountTogether(
    stated.filter(({ report }) => replaced.has(report)),
    showing,
    claims,
    (report) => {
      let last = report
      for (let next = replaced.get(last); next !== undefined;) {
        last = next
        next = replaced.get(last)
      }
      return standing.get(last)
    }
  )
  const byReport = new Map<R, Accounted<M>>([...standing, ...earlier])
  const summed = new Set(
    [...byReport.values()].flatMap(({ days }) => [...days])
  )
  const filed = new Set(claims.taken)
  for (const day of summed) for (const move of day.moves) filed.add(move)
  return {
    byReport: byReport as ReadonlyMap<R, Accounted<M>>,
    filed: filed as ReadonlySet<M>,
  }
})

// The `moves` that aren't among the `filed`. `unreadThrough` holds, by holder
// key, the day the newest of a holder's reports left unread was published: a
// move one of those could account for is left out too, since listed, a filed
// trade could show twice.
export const unfiledMoves = Effect.fnUntraced(function* <M extends KseiLine>(
  moves: ReadonlyArray<M>,
  filed: ReadonlySet<M>,
  unreadThrough: ReadonlyMap<HolderKey, WibDate>
) {
  const unfiled = moves.filter((move) => !filed.has(move))
  return yield* Effect.filter(unfiled, ({ day, holderKey }) => {
    const through = holderKey && unreadThrough.get(holderKey)
    return through === undefined
      ? Effect.succeed(true)
      : Effect.map(
          transactionDays(day),
          (days) => (days.at(-1) ?? day) > through
        )
  })
})
