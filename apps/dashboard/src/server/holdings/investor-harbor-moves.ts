// What changed on Investor Harbor (spec apinrdw/kumora#733, "Moves"): each
// link's move, stored or its key's blocks summed, and its crossing of 5%,
// and the leavings its Off list comes from.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  type CustodianId,
  HolderKey,
  isRestated,
  REPORT_THRESHOLD,
} from "@/domain/holdings"
import {
  accountsAcross,
  type ShareFactor,
  sharesAcross,
} from "@/domain/share-splits"
import { placeOf } from "@/lib/investor-harbor-ids"

import type { ArchiveDb } from "../archive/archive-db.ts"
import { type Account, custodianOf } from "./investor-harbor-custodians.ts"
import {
  type KeyHolder,
  leftHolders,
  type Listed,
} from "./investor-harbor-holders.ts"
import {
  InvestorHarborLink,
  InvestorHarborMove,
  type InvestorHarborOffList,
  type StockLink,
  nameKey,
} from "./investor-harbor-schema.ts"

// The 5% band's threshold, % × 100.
const FIVE_PERCENT = REPORT_THRESHOLD.daily * 100

// A holding's leaving of its list: an above-5% day's or an above-1%
// month's Off-list line.
export const LeavingRow = Schema.Struct({
  stock_code: StockCode,
  band: InvestorHarborLink.fields.band,
  name: Schema.String,
  data_date: WibDate,
  stake_before: Schema.Number,
})

// A month holder's newest leaving of the above-5% list since the month:
// its key's, one row each.
export const CrossingRow = Schema.Struct({
  stock_code: StockCode,
  holder_key: HolderKey,
  data_date: WibDate,
})

// A stored move of an identity listed in its band's period.
export const MoveRow = Schema.Struct({
  stock_code: StockCode,
  band: InvestorHarborLink.fields.band,
  name: Schema.String,
  move: InvestorHarborMove.fields.kind,
  share_change: Schema.NullOr(Schema.Number),
  percentage_change: Schema.NullOr(Schema.Number),
})

// Each holding's latest leaving of either list, by its place: its key's
// leavings of its newest period left, summed (`leftHolders`).
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const leavings = Effect.fnUntraced(function* (
  rows: ReadonlyArray<typeof LeavingRow.Type>
) {
  const byPlace = new Map<string, InvestorHarborOffList>()
  for (const left of yield* leftHolders(rows)) {
    const place = yield* placeOf(left.code, left.key)
    const known = byPlace.get(place)
    if (known !== undefined && known.since >= left.period) continue
    byPlace.set(place, {
      code: left.code,
      band: left.band,
      holder: left.key,
      name: left.sum.name,
      since: WibDate.make(left.period),
      percentageHundredths: left.sum.stakeBefore,
    })
  }
  return byPlace
})

// Each month holder's day it left the above-5% list since the month, by
// its place: its key's, one row each, grouped in the query.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const crossingsDown = Effect.fnUntraced(function* (
  rows: ReadonlyArray<typeof CrossingRow.Type>
) {
  const since = new Map<string, WibDate>()
  for (const row of rows)
    since.set(yield* placeOf(row.stock_code, row.holder_key), row.data_date)
  return since
})

// A move's place: its band and its holding's place.
const movePlace = (
  band: InvestorHarborLink["band"],
  code: StockCode,
  holder: HolderKey
) => Effect.map(placeOf(code, holder), (place) => `${band} ${place}`)

// Each stored move of an identity listed in its band's period, by its
// band and the place of its name's key: a key of one block on the day and
// on the day before, or any key of a month, is one identity (Major holders
// follows a month's holder by its key, ADR 0129), so its line is its move.
//
// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
export const storedMoves = Effect.fnUntraced(function* (
  rows: ReadonlyArray<typeof MoveRow.Type>
) {
  const moves = new Map<string, typeof InvestorHarborMove.Type>()
  for (const row of rows) {
    const key = yield* nameKey(row.name)
    if (key === undefined) continue
    const place = yield* movePlace(row.band, row.stock_code, key)
    if (moves.has(place)) continue
    moves.set(place, {
      kind: row.move,
      shareChange: row.share_change ?? undefined,
      percentageChange: row.percentage_change ?? undefined,
    })
  }
  return moves
})

// A stock's 5%-band holders of the day and the day before, by key, each
// day's repeats folded alike (`listedHolders`).
interface DayHolders {
  readonly now: ReadonlyMap<HolderKey, KeyHolder<Listed>>
  readonly before: ReadonlyMap<HolderKey, KeyHolder<Listed>>
  // Whether the stock had a block on a day before: on its first, nothing
  // is compared, as Investor Tides compares nothing there.
  readonly compared: boolean
  // The stock's splits between the two days (`shareFactors`), read only for a
  // key of several blocks.
  readonly shareFactor: Effect.Effect<ShareFactor | undefined, never, ArchiveDb>
}

// `before` in the shares of `now`'s day.
//
// Decision: corporate actions adjust on read, to today's basis
// (apps/dashboard/docs/adr/0191-corporate-actions-adjust-on-read-to-today-s-basis.md)
const inSharesOf = Effect.fnUntraced(function* (
  now: Listed,
  before: Listed,
  factor: number
) {
  return {
    ...before,
    shares: yield* sharesAcross(
      factor,
      before.shares,
      now.shares,
      before.accounts.length
    ),
    accounts: yield* accountsAcross(factor, before.accounts, now.accounts),
  }
})

// What a key's blocks summed changed by against the day before's, in the
// day's shares, whatever split is between the two; by their % alone while that
// split's share factor is unknown.
const summedMove = Effect.fnUntraced(function* (
  now: Listed,
  before: Listed,
  factor: ShareFactor | undefined
): Effect.fn.Return<typeof InvestorHarborMove.Type | undefined> {
  const percentageChange = now.hundredths - before.hundredths
  if (factor === "unknown")
    return percentageChange === 0
      ? undefined
      : {
          kind: percentageChange > 0 ? "up" : "down",
          shareChange: undefined,
          percentageChange,
        }
  const from =
    factor === undefined ? before : yield* inSharesOf(now, before, factor)
  if (yield* isRestated(from, now)) return undefined
  const shareChange = now.shares - from.shares
  if (shareChange !== 0)
    return {
      kind: shareChange > 0 ? "up" : "down",
      shareChange,
      percentageChange,
    }
  return (yield* crossedCustodians(from.accounts, now.accounts))
    ? { kind: "transfer", shareChange, percentageChange }
    : undefined
})

// A 5%-band link's move. A key of one block on the day and at most one on
// the day before is one identity: its stored move (ADR 0134). A key of
// several blocks on either day moves by its blocks summed on both days, as
// one holder: New with none the day before, none when its shares were only
// restated, else Up or Down by its shares, its % change every block's on both
// days, else a Transfer when shares crossed custodians between its accounts,
// whichever blocks they sit in (`summedMove`).
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
const dayMove = Effect.fnUntraced(function* (
  key: HolderKey,
  day: DayHolders,
  stored: typeof InvestorHarborMove.Type | undefined
) {
  const now = day.now.get(key)
  const before = day.before.get(key)
  if (now === undefined || (now.blocks === 1 && (before?.blocks ?? 0) <= 1))
    return stored
  if (before === undefined)
    return day.compared
      ? ({
          kind: "new",
          shareChange: now.sum.shares,
          percentageChange: undefined,
        } satisfies typeof InvestorHarborMove.Type)
      : undefined
  return yield* summedMove(now.sum, before.sum, yield* day.shareFactor)
})

// Whether shares left some custodians for others between two days'
// securities accounts: each custodian's accounts netted, a custodian as
// one by its broker code, else its name (`custodianOf`), so shares moved
// between accounts at one custodian cancel out.
//
// Decision: broker codes are looked up on read
// (apps/dashboard/docs/adr/0132-broker-codes-are-looked-up-on-read.md)
const crossedCustodians = Effect.fnUntraced(function* (
  before: ReadonlyArray<Account>,
  now: ReadonlyArray<Account>
) {
  const net = new Map<CustodianId, number>()
  for (const [accounts, sign] of [
    [before, -1],
    [now, 1],
  ] as const)
    for (const { custodian, scripless } of accounts) {
      const { id } = yield* custodianOf(custodian)
      net.set(id, (net.get(id) ?? 0) + sign * scripless)
    }
  return [...net.values()].some((change) => change !== 0)
})

// What changed since each band's period before, and across the bands'
// periods: a stock's links' stored moves and a crossing of 5%. A ≥1% holder
// at 5% or more with no above-5% holder of its key that day is drawn like any
// other of the 1% band: no mark.
export const changesOf = Effect.fnUntraced(function* (
  periods: {
    readonly day: WibDate | undefined
    readonly month: WibDate | undefined
  },
  stock: {
    readonly links: ReadonlyArray<StockLink>
    readonly day: DayHolders
    // Each month holder's %, by key.
    readonly inMonth: ReadonlyMap<HolderKey, number>
  },
  moves: ReadonlyMap<string, typeof InvestorHarborMove.Type>,
  // Each month holder's day it left the above-5% list, by place.
  downSince: ReadonlyMap<string, WibDate>
) {
  const out: Array<InvestorHarborLink> = []
  for (const link of stock.links) {
    const place = yield* placeOf(link.code, link.holder)
    const stored = moves.get(
      yield* movePlace(link.band, link.code, link.holder)
    )
    out.push({
      ...link,
      move:
        link.band === "5%"
          ? yield* dayMove(link.holder, stock.day, stored)
          : stored,
      crossing: yield* crossingOf(
        link,
        periods.month,
        stock.inMonth.get(link.holder),
        downSince.get(place)
      ),
    })
  }
  return out
})

const crossingOf = (
  link: StockLink,
  month: WibDate | undefined,
  monthHundredths: number | undefined,
  down: WibDate | undefined
) =>
  Effect.sync((): InvestorHarborLink["crossing"] => {
    if (
      link.band === "5%" &&
      monthHundredths !== undefined &&
      monthHundredths < FIVE_PERCENT
    )
      return { kind: "up into 5%", monthHundredths }
    if (
      link.band === "1%" &&
      down !== undefined &&
      month !== undefined &&
      down > month
    )
      return { kind: "down out of 5%", since: down }
    return undefined
  })
