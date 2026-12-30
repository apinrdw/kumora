// KSEI moves (GLOSSARY.md) and the ownership-change reports that account for
// them (spec apinrdw/kumora#1171, "Matching"). Pure: the read is
// server/ownership-changes/ksei-moves.ts.
import { isTradingDay, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { shiftDay } from "../lib/broker-inventory.ts"
import { groupBy } from "../lib/group-by.ts"
import type { Move } from "../lib/holder-identity.ts"
import { type HolderKey, isRestated } from "./holdings.ts"

// What the holder did, as its Daily holders line says.
export const KseiMoveKind = Schema.Literals([
  "new",
  "up",
  "down",
  "off list",
] satisfies ReadonlyArray<Move>)

// A holder's line of one day in KSEI's above-5% record, shares exact. A
// Transfer is none: its total is unchanged.
export interface KseiLine {
  readonly day: WibDate
  // Undefined for a name of no word a holder key keeps, which matches no
  // report.
  readonly holderKey: HolderKey | undefined
  readonly move: typeof KseiMoveKind.Type
  // Against the trading day before, in the day's shares, whatever split is
  // between them; New's its whole holding, Off list's its whole last one out.
  readonly change: number
  // % × 100, the day before's and the day's; null off the list.
  readonly stakeBefore: number | null
  readonly stakeNow: number | null
  // Its shares that day, or those of another holder of its name and
  // percentage, which are within 0.2% of its own; null off the list.
  readonly heldAbout: number | null
}

// A line that is a KSEI move: not a stock split or the like (isRestated). A
// day derived before Daily holder moves left those out still stores them.
export const isKseiMove = Effect.fnUntraced(function* (line: KseiLine) {
  const { change, heldAbout, stakeBefore, stakeNow } = line
  if (heldAbout === null || stakeBefore === null || stakeNow === null)
    return true
  return !(yield* isRestated(
    { shares: heldAbout - change, hundredths: stakeBefore },
    { shares: heldAbout, hundredths: stakeNow }
  ))
})

export const TransactionKind = Schema.Literals(["buy", "sell", "other"])

// A holder's report in an ownership change, as filed, null what it doesn't
// state.
export interface FiledTrades {
  readonly holderKey: HolderKey
  readonly sharesBefore: number | null
  readonly sharesAfter: number | null
  readonly transactions: ReadonlyArray<{
    readonly kind: typeof TransactionKind.Type
    readonly shares: number | null
    readonly date: string | null
  }>
}

// The most trading days KSEI's record follows a transaction by: most settle
// two after.
export const MOST_LAG = 3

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
//
// It, `take`, `agreeing` and `ownOn` are plain functions, not Effects: the
// match calls them for every trade and holding of every report. Measured
// 2026-12-26 on the dev machine, 10,000 reports against 5,000 moves: 185 ms
// plain, 299 ms with them as Effects. What calls them stays an Effect.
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

// One day's trade of a report, its buys less its sells, and the move of its
// own: undefined with none, though its report can have one the trade shares, or
// an Off list move an earlier trade made.
interface TradeMove<M> {
  readonly net: number
  // The day has only buys or only sells.
  readonly isOneSided: boolean
  readonly own: M | undefined
}

// What KSEI's record has of a report: the moves of its trades and holdings,
// the days whose every move its trades sum to, and by its day each trade that
// has a move to find.
interface Matched<M> {
  readonly moves: ReadonlySet<M>
  readonly days: ReadonlySet<KseiDay<M>>
  readonly byDay: ReadonlyMap<WibDate, TradeMove<M>>
}
export interface Accounted<M> extends Matched<M> {
  // Whether no other ownership change has a move of `days`: with one that does,
  // the sum doesn't tell which moves this report's trades made.
  readonly isSumItsOwn: boolean
}

// A claim is one trade, a day's buys less sells, or one holding, the shares
// before or after with its report's transaction days, as filed, however many
// reports state it. It has one move of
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
  { report: { holderKey, transactions }, nets }: Stated<FiledTrades>,
  showing: Showing<M>
) =>
  Effect.sync(() => {
    const daysOf = (side: "buy" | "sell") =>
      new Set(
        transactions.flatMap(({ kind, date }) => (kind === side ? date : []))
      )
    const [bought, sold] = [daysOf("buy"), daysOf("sell")]
    return [...nets]
      .filter(([, net]) => !Number.isNaN(net) && net !== 0)
      .map(([day, net]) => ({
        day,
        net,
        isOneSided: !(bought.has(day) && sold.has(day)),
        claim: `trade ${day} ${net} ${holderKey}`,
        showing: () => showing(holderKey, day),
        agreeing: () =>
          showing(holderKey, day).flatMap(
            ({ byChange }) => byChange.get(net) ?? []
          ),
      }))
  })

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

// A report being matched: the moves it has so far, those of its holdings that
// another report has, its trades, and what each has.
interface Matching<M extends KseiLine, R extends FiledTrades> {
  readonly stated: Stated<R>
  readonly moves: Set<M>
  readonly shared: Set<M>
  readonly byDay: Map<WibDate, TradeMove<M>>
  readonly trades: Effect.Success<ReturnType<typeof tradesOf<M>>>
}

// What a holding's move says of a trade that can be in it: it is the trade's
// too unless the trade has one of its own size on a day `ownOn` allows. An
// Off list move's is `after` the trade it turns on where it is a later one's,
// which can have settled with it: only its report's sum can tell.
interface InHolding<M> {
  readonly move: M
  readonly after: boolean
  readonly ownOn: (day: WibDate) => boolean
}

// The day, among `shown`, of the trade a holding's move turns on, by the
// shares held as `stated`'s trades add up: the New move's is the one that
// reached the holding, by a buy up to it, and the Off list move's the one that
// left it, by a sell from it. None where no such day is shown, or where the
// report's trades also start from the New move's holding or end at the Off list
// move's: another's trade made the move. Where they don't add up, every trade
// shown is taken to have led to the New move, and the first to have ended the
// Off list one.
const turnOf = (
  { report: { sharesBefore, sharesAfter }, nets }: Stated<FiledTrades>,
  kind: "new" | "off list",
  shown: ReadonlyArray<WibDate>
) =>
  Effect.sync(() => {
    const days = [...nets.keys()].sort()
    const reached = new Map<WibDate, number>()
    let held = sharesBefore ?? NaN
    for (const day of days) {
      held += nets.get(day) ?? NaN
      reached.set(day, held)
    }
    if (held !== sharesAfter) return kind === "new" ? shown.at(-1) : shown[0]
    if (sharesBefore === sharesAfter) return undefined
    const net = (day: WibDate) => nets.get(day) ?? 0
    return kind === "new"
      ? shown.find(
          (day) =>
            reached.get(day) === sharesAfter &&
            shown.some((each) => each <= day && net(each) > 0)
        )
      : shown.find(
          (day) =>
            (reached.get(day) ?? NaN) - net(day) === sharesBefore &&
            shown.some((each) => each >= day && net(each) < 0)
        )
  })

const inHolding = <M extends KseiLine>(move: M, day: WibDate, turn: WibDate) =>
  Effect.sync((): InHolding<M> | undefined => {
    // KSEI lists the holding after these trades: their own moves came before.
    if (move.move === "new")
      return day <= turn
        ? { move, after: false, ownOn: (own) => own < move.day }
        : undefined
    // The holding was unchanged until this trade took it off the list. A later
    // trade can have settled with it, or on its own.
    if (day < turn) return undefined
    return { move, after: day > turn, ownOn: () => day > turn }
  })

// The trades of `matching` that can be in its holding's `move`, by claim.
const tradesIn = Effect.fnUntraced(function* <M extends KseiLine>(
  { stated, trades }: Matching<M, FiledTrades>,
  kind: "new" | "off list",
  move: M
) {
  const shown = trades
    .filter((trade) => trade.showing().some(({ day }) => day === move.day))
    .sort((a, b) => a.day.localeCompare(b.day))
  const turn = yield* turnOf(
    stated,
    kind,
    shown.map(({ day }) => day)
  )
  if (turn === undefined) return []
  const found = yield* Effect.forEach(shown, ({ claim, day }) =>
    Effect.map(inHolding(move, day, turn), (holding) => ({ claim, holding }))
  )
  return found.flatMap(({ claim, holding }) =>
    holding === undefined ? [] : [{ claim, holding }]
  )
})

// Gives each of `own` the moves of its holdings, and returns, by its claim,
// the earliest of them that a trade is in.
const matchHoldings = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  own: ReadonlyArray<Matching<M, R>>,
  showing: Showing<M>,
  { take }: Claims<M>
) {
  const found: Array<{ claim: string; holding: InHolding<M> }> = []
  for (const matching of own)
    for (const each of yield* holdingsOf(matching.stated, showing)) {
      const claimed = take(each.claim, each.agreeing)
      if (claimed === undefined) continue
      const { move, shared } = claimed
      if (shared) {
        matching.shared.add(move)
        continue
      }
      matching.moves.add(move)
      found.push(...(yield* tradesIn(matching, each.kind, move)))
    }
  // The earliest last, so it is the one kept.
  found.sort((a, b) => b.holding.move.day.localeCompare(a.holding.move.day))
  return new Map(found.map(({ claim, holding }) => [claim, holding] as const))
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
      shared: new Set(),
      byDay: new Map(),
      trades,
    }))
  )
  const holdings = yield* matchHoldings(own, showing, claims)
  // By their day, the earliest first: a later trade of the same size can be
  // shown until as late a day or later, so none is left without a move that
  // another order would give it.
  const inOrder = own
    .flatMap((each) => each.trades.map((trade) => ({ ...each, trade })))
    .sort((a, b) => a.trade.day.localeCompare(b.trade.day))
  const unmatched = new Set<Stated<R>>()
  for (const { stated, moves, byDay, trade } of inOrder) {
    const holding = holdings.get(trade.claim)
    const claimed = claims.take(
      trade.claim,
      () =>
        holding === undefined
          ? trade.agreeing()
          : trade.agreeing().filter(({ day }) => holding.ownOn(day)),
      holding?.move
    )
    if (claimed !== undefined) moves.add(claimed.move)
    const isItsOwn =
      claimed !== undefined &&
      !claimed.shared &&
      !(holding?.after === true && claimed.move === holding.move)
    byDay.set(trade.day, {
      net: trade.net,
      isOneSided: trade.isOneSided,
      own: isItsOwn ? claimed.move : undefined,
    })
    if (!isItsOwn) unmatched.add(stated)
  }
  // A holding another report has is KSEI's record of this one only where its
  // trades have none.
  for (const { moves, shared } of own)
    if (moves.size === 0) for (const move of shared) moves.add(move)
  const accounted = yield* Effect.forEach(own, ({ stated, moves, byDay }) =>
    Effect.map(
      unmatched.has(stated)
        ? summedDays(stated, showing)
        : Effect.succeed<ReadonlySet<KseiDay<M>>>(new Set()),
      (days) => [stated.report, { moves, days, byDay }] as const
    )
  )
  return accounted.filter(([, { moves, days }]) => moves.size + days.size > 0)
})

// The own move of each of a replaced report's `trades`, given `moves`, all it
// accounts for. The two are one ownership change, so a trade both state has the
// move it has in `standing`, and any other the one it was found, where that is
// the own one there of a trade this report doesn't state.
const ownWithin = <M>(
  { byDay }: Matched<M>,
  moves: ReadonlySet<M>,
  trades: ReadonlyArray<
    Pick<TradeMove<M>, "net" | "isOneSided"> & {
      readonly day: WibDate
      readonly move: M | undefined
    }
  >
) =>
  Effect.sync(() => {
    const both = new Map(
      trades.flatMap(({ day, net }) => {
        const same = byDay.get(day)
        return same?.net === net ? [[day, same.own] as const] : []
      })
    )
    const others = new Set([...byDay.values()].map(({ own }) => own))
    for (const own of both.values()) others.delete(own)
    return new Map(
      trades.map(({ day, net, isOneSided, move }) => {
        const found = others.has(move) ? move : undefined
        const own = both.has(day) ? both.get(day) : found
        const isItsOwn = own !== undefined && moves.has(own)
        return [
          day,
          { net, isOneSided, own: isItsOwn ? own : undefined },
        ] as const
      })
    )
  })

// What a replaced report accounts for: those of `standing`, the moves of the
// report that stands for it, that its own figures agree with. It claims none.
//
// Decision: insider net buying counts insider trades alone, each once, on read
// (apps/dashboard/docs/adr/0199-insider-net-buying-counts-insider-trades-alone-each-once-on-read.md)
const accountWithin = Effect.fnUntraced(function* <M extends KseiLine>(
  stated: Stated<FiledTrades>,
  showing: Showing<M>,
  standing: Matched<M>
) {
  const summed = new Set([...standing.days].map(({ day }) => day))
  const stands = (move: M) => standing.moves.has(move) || summed.has(move.day)
  const moves = new Set<M>()
  for (const { agreeing } of yield* holdingsOf(stated, showing)) {
    const move = agreeing().find(stands)
    if (move !== undefined) moves.add(move)
  }
  const trades = (yield* tradesOf(stated, showing)).map((trade) => {
    const move = trade
      .agreeing()
      .find((each) => stands(each) && !moves.has(each))
    if (move !== undefined) moves.add(move)
    return { ...trade, move }
  })
  const unmatched = trades.some(({ move }) => move === undefined)
  const days = unmatched ? yield* summedDays(stated, showing) : new Set<never>()
  const within = [...days].every(
    (day) => standing.days.has(day) || day.moves.every(stands)
  )
  return {
    moves,
    days: within ? days : new Set<never>(),
    byDay: yield* ownWithin(standing, moves, trades),
  } satisfies Matched<M>
})

// Accounted's `isSumItsOwn`, given the moves `taken` by a trade or a holding,
// and by the sums of what is `matched`, for a report's `days` and `byDay`, that
// of the one that stands for its ownership change. A report and those that
// replace it are one ownership change, known by the last of them. A day can be
// in the sum of every report, so its taken moves are counted once.
const makeIsSumItsOwn = <M extends KseiLine, R>(
  taken: ReadonlySet<M>,
  matched: ReadonlyMap<R, Matched<M>>,
  replaced: ReadonlyMap<R, R>
) =>
  Effect.sync(() => {
    const lastOf = (report: R) => {
      let last = report
      let next = replaced.get(last)
      while (next !== undefined) {
        last = next
        next = replaced.get(last)
      }
      return last
    }
    // The one ownership change whose sum has a day, undefined with several.
    const summing = new Map<KseiDay<M>, R | undefined>()
    for (const [report, { days }] of matched) {
      if (days.size === 0) continue
      const last = lastOf(report)
      for (const day of days)
        summing.set(
          day,
          summing.has(day) && summing.get(day) !== last ? undefined : last
        )
    }
    const takenOn = new Map<KseiDay<M>, number>()
    const countOn = (day: KseiDay<M>) => {
      const count =
        takenOn.get(day) ?? day.moves.filter((move) => taken.has(move)).length
      takenOn.set(day, count)
      return count
    }
    return (days: Matched<M>["days"], byDay: Matched<M>["byDay"]) => {
      let others = 0
      const summed = new Set<WibDate>()
      for (const day of days) {
        if (summing.get(day) === undefined) return false
        others += countOn(day)
        summed.add(day.day)
      }
      for (const own of new Set([...byDay.values()].map((each) => each.own)))
        if (own !== undefined && summed.has(own.day)) others -= 1
      return others === 0
    }
  })

// What each of `turn` accounts for: within what the report that stands for it
// does, or matched together where none does yet.
const accountTurn = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  turn: ReadonlyArray<Stated<R>>,
  standsFor: ReadonlyMap<R, Matched<M>>,
  showing: Showing<M>,
  claims: Claims<M>
) {
  const alone = turn
    .filter(({ report }) => !standsFor.has(report))
    .sort((a, b) => (a.days[0] ?? "").localeCompare(b.days[0] ?? ""))
  const accounted = yield* accountTogether(alone, showing, claims)
  for (const each of turn) {
    const standing = standsFor.get(each.report)
    if (standing === undefined) continue
    const own = yield* accountWithin(each, showing, standing)
    if (own.moves.size + own.days.size > 0) accounted.push([each.report, own])
  }
  return accounted
})

// What each of `reports` accounts for, by the report, in turns: first those
// nothing replaces, then those they replaced, and so on back. The first of
// such a chain to account for a move stands for every report before it; until
// one does, each is matched as if nothing replaced it. `standsFor` has what the
// one that stands for a report accounts for.
const accountInTurn = Effect.fnUntraced(function* <
  M extends KseiLine,
  R extends FiledTrades,
>(
  reports: ReadonlyArray<Stated<R>>,
  replaced: ReadonlyMap<R, R>,
  showing: Showing<M>,
  claims: Claims<M>
) {
  const before = yield* groupBy(reports, ({ report }) => replaced.get(report))
  const matched = new Map<R, Matched<M>>()
  const standsFor = new Map<R, Matched<M>>()
  let turn = before.get(undefined) ?? []
  while (turn.length > 0) {
    for (const [report, own] of yield* accountTurn(
      turn,
      standsFor,
      showing,
      claims
    ))
      matched.set(report, own)
    turn = turn.flatMap(({ report }) => {
      const earlier = before.get(report) ?? []
      const stands = standsFor.get(report) ?? matched.get(report)
      if (stands !== undefined)
        for (const each of earlier) standsFor.set(each.report, stands)
      return earlier
    })
  }
  return { matched, standsFor }
})

// The moves each of a stock's `reports` accounts for, and `filed`, those any
// does; a report that accounts for none isn't in `byReport`. `moves` are the
// stock's KSEI moves, so one not in `filed` is a move nobody filed. Shares
// agree exactly or not at all, on a KSEI day that can show the transaction:
// - one day's buys less sells with one move's change;
// - the holding after or before with a New or an Off list move's;
// - all its buys less sells with all the moves its trades can show, where one
//   of those trades has no move of its own.
// A trade in a holding that a New or an Off list move shows goes with that
// move, unless it has one of its own size on a day InHolding allows. Any other
// has the earliest move that no other trade has (makeClaims).
//
// `replaced` gives the later report that states one again
// (replaced-reports.ts). The two state the same trades, so the
// earlier accounts only for moves the later does, where its own figures agree
// with them, unless the later accounts for none (accountInTurn).
//
// `moves` are all the stock's after `cutThrough`, or all it has.
//
// What it returns grows with the moves and with the transactions, not with
// one times the other: a sum names its KSEI days, which reports share, not
// their moves, and a trade its own move at most.
//
// Decision: a stock's holders are read from its newest periods that fit a row budget
// (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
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
  const stated = yield* Effect.forEach(reports, (each) =>
    statedOf(each, cutThrough)
  )
  const { matched, standsFor } = yield* accountInTurn(
    stated,
    replaced,
    showing,
    claims
  )
  const isSumItsOwn = yield* makeIsSumItsOwn(claims.taken, matched, replaced)
  const byReport = new Map(
    [...matched].map(([report, own]) => {
      const { byDay } = standsFor.get(report) ?? own
      return [
        report,
        { ...own, isSumItsOwn: isSumItsOwn(own.days, byDay) },
      ] as const
    })
  )
  const summed = new Set(
    [...byReport.values()].flatMap(({ days }) => [...days])
  )
  const filed = new Set(claims.taken)
  for (const day of summed) for (const move of day.moves) filed.add(move)
  return {
    byReport,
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
