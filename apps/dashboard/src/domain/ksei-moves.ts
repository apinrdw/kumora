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
  // Every day of a transaction the record is read for, the earliest first.
  readonly days: ReadonlyArray<WibDate>
  // The buys less the sells of each day with either.
  readonly nets: ReadonlyMap<WibDate, number>
}

// Given `cutThrough`, a trade up to that day states nothing: its moves can be
// among those the record's read cut off.
const statedOf = <R extends FiledTrades>(
  report: R,
  cutThrough: WibDate | undefined
) =>
  Effect.sync((): Stated<R> => {
    const days = new Set<WibDate>()
    const nets = new Map<WibDate, number>()
    // A buy or sell without a usable day can be any day's.
    const undated = report.transactions.some(
      ({ kind, date }) => kind !== "other" && !isRealDay(date)
    )
    const isCut = (day: WibDate) =>
      cutThrough !== undefined && day <= cutThrough
    for (const { kind, shares, date } of report.transactions) {
      if (!isRealDay(date)) continue
      if (!isCut(date)) days.add(date)
      if (kind === "other") continue
      const net = nets.get(date) ?? (undated || isCut(date) ? NaN : 0)
      nets.set(date, net + (kind === "buy" ? 1 : -1) * (shares ?? NaN))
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
// before or after, as filed, however many reports state it. It has one move of
// its own at most: the earliest that agrees with it and that no other claim
// has. Where others have them all it shares the earliest: KSEI's record still
// agrees with it, and no other move is left out of the list for it. A trade
// that is part of a holding has that one's move before it shares another's.
interface Claimed<M> {
  readonly move: M
  readonly shared: boolean
}

const makeClaims = <M extends KseiLine>() =>
  Effect.sync(() => {
    const has = new Map<string, Claimed<M> | undefined>()
    const taken = new Set<M>()
    // `agreeing` gives the earliest first.
    const take = (
      claim: string,
      agreeing: () => ReadonlyArray<M>,
      holding?: M
    ) => {
      if (has.has(claim)) return has.get(claim)
      const moves = agreeing()
      const free = moves.find((each) => !taken.has(each))
      const own = free ?? holding
      const move = own ?? moves[0]
      const claimed = move && { move, shared: own === undefined }
      has.set(claim, claimed)
      if (move !== undefined) taken.add(move)
      return claimed
    }
    return { take, taken: taken as ReadonlySet<M> }
  })
type Claims<M extends KseiLine> = Effect.Success<
  ReturnType<typeof makeClaims<M>>
>

// A report's trades whose shares are known, but a day that bought as much as
// it sold: it has no move to find.
const tradesOf = <M extends KseiLine>(
  { report: { holderKey }, nets }: Stated<FiledTrades>,
  showing: Showing<M>
) =>
  Effect.sync(() =>
    [...nets]
      .filter(([, net]) => !Number.isNaN(net) && net !== 0)
      .map(([day, net]) => ({
        day,
        claim: `trade ${day} ${net} ${holderKey}`,
        showing: () => showing(holderKey, day),
        agreeing: () =>
          showing(holderKey, day).flatMap(
            ({ byChange }) => byChange.get(net) ?? []
          ),
      }))
  )

// A report's holdings: the New move with the one it ends at and the Off list
// move with the one it starts from. KSEI doesn't list the other side, so such
// a move's change is the whole holding, no trade.
const holdingsOf = <M extends KseiLine>(
  { report, days }: Stated<FiledTrades>,
  showing: Showing<M>
) =>
  Effect.sync(() => {
    const { holderKey, sharesBefore, sharesAfter } = report
    return (
      [
        ["new", sharesAfter ?? NaN],
        ["off list", -(sharesBefore ?? NaN)],
      ] as const
    ).map(([kind, change]) => ({
      kind,
      claim: `${kind} ${change} ${days.join()} ${holderKey}`,
      agreeing: () =>
        days
          .flatMap((day) => showing(holderKey, day))
          .flatMap(({ byChange }) => byChange.get(change) ?? [])
          .filter(({ move }) => move === kind),
    }))
  })

// The KSEI days that can show `stated`'s trades, where all the holder's moves
// on them come to all its buys less sells. One that comes to 0 agrees with
// none: moves that cancel out would match any.
const summedDays = <M>(
  { report, nets }: Stated<FiledTrades>,
  showing: Showing<M>
) =>
  Effect.sync((): ReadonlySet<KseiDay<M>> => {
    const days = new Set(
      [...nets.keys()].flatMap((day) => showing(report.holderKey, day))
    )
    let bought = 0
    for (const net of nets.values()) bought += net
    let moved = 0
    for (const { change } of days) moved += change
    return bought !== 0 && moved === bought ? days : new Set()
  })

// A report being matched: the moves it has so far, and its trades.
interface Matching<M extends KseiLine, R extends FiledTrades> {
  readonly stated: Stated<R>
  readonly moves: Set<M>
  readonly trades: Effect.Success<ReturnType<typeof tradesOf<M>>>
}

// Gives each of `own` the moves of its holdings, and returns, by its claim,
// the earliest of them that a trade is part of.
const matchHoldings = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  own: ReadonlyArray<Matching<M, R>>,
  showing: Showing<M>,
  { take }: Claims<M>
) {
  const partOf = new Map<string, M>()
  for (const { stated, moves, trades } of own)
    for (const { claim, agreeing } of yield* holdingsOf(stated, showing)) {
      const move = take(claim, agreeing)?.move
      if (move === undefined) continue
      moves.add(move)
      const shown = trades.filter((trade) =>
        trade.showing().some(({ day }) => day === move.day)
      )
      for (const { claim: trade } of shown)
        if (move.day < (partOf.get(trade)?.day ?? "9999"))
          partOf.set(trade, move)
    }
  return partOf as ReadonlyMap<string, M>
})

// What each of `reports` accounts for, matched together: their holdings, then
// their trades, then the sum of a report with a trade that has no move of its
// own: where each has one, the other moves of its days are no part of it. One
// that accounts for nothing is left out.
const accountTogether = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(reports: ReadonlyArray<Stated<R>>, showing: Showing<M>, claims: Claims<M>) {
  const own = yield* Effect.forEach(reports, (stated) =>
    Effect.map(tradesOf(stated, showing), (trades): Matching<M, R> => ({
      stated,
      moves: new Set(),
      trades,
    }))
  )
  const partOf = yield* matchHoldings(own, showing, claims)
  // By their day, the earliest first: a later trade of the same size can be
  // shown until as late a day or later, so none is left without a move that
  // another order would give it.
  const inOrder = own
    .flatMap((each) => each.trades.map((trade) => ({ ...each, trade })))
    .sort((a, b) => a.trade.day.localeCompare(b.trade.day))
  const unmatched = new Set<Stated<R>>()
  for (const { stated, moves, trade } of inOrder) {
    const holding = partOf.get(trade.claim)
    // The holding a New move shows can follow a move of the trade's own size.
    // The one an Off list move ended was the holding before the trade, which
    // then has no earlier move.
    const claimed = claims.take(
      trade.claim,
      () =>
        holding === undefined
          ? trade.agreeing()
          : trade
              .agreeing()
              .filter(({ day }) => holding.move === "new" && day < holding.day),
      holding
    )
    if (claimed !== undefined) moves.add(claimed.move)
    if (claimed === undefined || claimed.shared) unmatched.add(stated)
  }
  const accounted = yield* Effect.forEach(own, ({ stated, moves }) =>
    Effect.map(
      unmatched.has(stated)
        ? summedDays(stated, showing)
        : Effect.succeed<ReadonlySet<KseiDay<M>>>(new Set()),
      (days) => [stated.report, { moves, days }] as const
    )
  )
  return accounted.filter(([, { moves, days }]) => moves.size + days.size > 0)
})

// What a replaced report accounts for: those of `standing`, the moves of the
// report that stands for it, that its own figures agree with. It claims none.
const accountWithin = Effect.fnUntraced(function* <M extends KseiLine>(
  stated: Stated<FiledTrades>,
  showing: Showing<M>,
  standing: Accounted<M>
) {
  const summed = new Set([...standing.days].map(({ day }) => day))
  const stands = (move: M) => standing.moves.has(move) || summed.has(move.day)
  const moves = new Set<M>()
  for (const { agreeing } of yield* holdingsOf(stated, showing)) {
    const move = agreeing().find(stands)
    if (move !== undefined) moves.add(move)
  }
  let unmatched = false
  for (const { agreeing } of yield* tradesOf(stated, showing)) {
    const move = agreeing().find((each) => stands(each) && !moves.has(each))
    if (move === undefined) unmatched = true
    else moves.add(move)
  }
  const days = unmatched ? yield* summedDays(stated, showing) : new Set<never>()
  const within = [...days].every(
    (day) => standing.days.has(day) || day.moves.every(stands)
  )
  return {
    moves,
    days: within ? days : new Set<never>(),
  } satisfies Accounted<M>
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
// `moves` are all the stock's after `cutThrough`, or all it has.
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
  replaced: ReadonlyMap<R, R>,
  cutThrough?: WibDate
) {
  const showing = yield* showingOf(moves)
  const claims = yield* makeClaims<M>()
  const stated = (yield* Effect.forEach(reports, (each) =>
    statedOf(each, cutThrough)
  )).sort((a, b) => (a.days[0] ?? "").localeCompare(b.days[0] ?? ""))
  const standsFor = (report: R) => {
    let last = report
    for (let next = replaced.get(last); next !== undefined;) {
      last = next
      next = replaced.get(last)
    }
    return last
  }
  const standing = new Map(
    yield* accountTogether(
      stated.filter(({ report }) => !replaced.has(report)),
      showing,
      claims
    )
  )
  const earlier = stated.filter(({ report }) => replaced.has(report))
  const alone = yield* accountTogether(
    earlier.filter(({ report }) => !standing.has(standsFor(report))),
    showing,
    claims
  )
  const within = yield* Effect.forEach(
    earlier,
    Effect.fnUntraced(function* (each) {
      const own = standing.get(standsFor(each.report))
      if (own === undefined) return []
      const has = yield* accountWithin(each, showing, own)
      return has.moves.size + has.days.size === 0
        ? []
        : [[each.report, has] as const]
    })
  )
  const byReport = new Map<R, Accounted<M>>([
    ...standing,
    ...alone,
    ...within.flat(),
  ])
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
// trade could show twice. So is one a trade up to `cutThrough` could have made,
// which accountedMoves doesn't judge.
export const unfiledMoves = Effect.fnUntraced(function* <M extends KseiLine>(
  moves: ReadonlyArray<M>,
  filed: ReadonlySet<M>,
  unreadThrough: ReadonlyMap<HolderKey, WibDate>,
  cutThrough?: WibDate
) {
  const unfiled = moves.filter((move) => !filed.has(move))
  return yield* Effect.filter(unfiled, ({ day, holderKey }) => {
    const unread = holderKey && unreadThrough.get(holderKey)
    const through = [unread ?? "", cutThrough ?? ""].sort()[1] ?? ""
    return through === ""
      ? Effect.succeed(true)
      : Effect.map(
          transactionDays(day),
          (days) => (days.at(-1) ?? day) > through
        )
  })
})
