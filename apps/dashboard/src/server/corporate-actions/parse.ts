// Kept Stockbit replies parsed into corporate actions (spec
// apinrdw/kumora#1113, issue apinrdw/kumora#1116), each checked against the
// Day close before it applies. A reply is parsed as it arrives, never from
// the table: a parser fix takes effect with the relay's next daily lists, and
// for older actions with its next weekly backfill.
// Decision: corporate actions come from Stockbit through the relay
// (packages/relay/docs/adr/0037-corporate-actions-come-from-stockbit-through-the-relay.md)
import type { CorporateActionType } from "@workspace/relay"
import { StockCode, WibDate, tickAt } from "@workspace/relay"
import { Array, Effect, Option, Result, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { readCloses } from "./closes.ts"
import { termsFactor } from "./factor.ts"
import type { CorporateActionKind } from "./action.ts"
import {
  eachUnresolved,
  list,
  settle,
  type Checked,
  type ReplyOrder,
  type Terms,
} from "./store.ts"

type Kind = typeof CorporateActionKind.Type

interface Parsed extends Terms {
  // Stockbit's id for the action, kept across its corrections.
  readonly stockbitId: string
}

// Stockbit's share counts are integers in strings. The formatted `*_ratio`
// uses Indonesian thousands separators and `*_factor` is a share multiplier,
// so neither is read.
const Shares = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isGreaterThan(0)
)

// A reverse split comes in the split's fields.
const SplitRow = Schema.Struct({
  stocksplit_id: Schema.String,
  company_symbol: StockCode,
  stocksplit_exdate: WibDate,
  stocksplit_old: Shares,
  stocksplit_new: Shares,
})

const RightsRow = Schema.Struct({
  rightissue_id: Schema.String,
  company_symbol: StockCode,
  rightissue_exdate: WibDate,
  rightissue_old: Shares,
  rightissue_new: Shares,
  rightissue_price: Schema.Int.check(Schema.isGreaterThan(0)),
})

// Bonus shares and stock dividends, in the split's fields but for the id:
// `stocksplit_new` is what comes on top of the old, and `stocksplit_paymentdate`
// the day the new shares are paid out (apinrdw/kumora#1375).
const BonusRow = Schema.Struct({
  sahambonus_id: Schema.String,
  company_symbol: StockCode,
  stocksplit_exdate: WibDate,
  stocksplit_old: Shares,
  stocksplit_new: Shares,
  stocksplit_paymentdate: WibDate,
}).check(
  Schema.makeFilter(
    (row) =>
      row.stocksplit_paymentdate > row.stocksplit_exdate ||
      "the payout day must come after the ex-date"
  )
)

const decodeSplit = Schema.decodeUnknownResult(SplitRow)
const decodeRights = Schema.decodeUnknownResult(RightsRow)
const decodeBonus = Schema.decodeUnknownResult(BonusRow)

const splitOf = (kind: Kind) => (row: unknown) =>
  Result.map(decodeSplit(row), (split): Parsed => ({
    code: split.company_symbol,
    kind,
    exDate: split.stocksplit_exdate,
    oldShares: split.stocksplit_old,
    newShares: split.stocksplit_new,
    exercisePrice: null,
    paidOn: null,
    stockbitId: split.stocksplit_id,
  }))

const rightsOf = (row: unknown) =>
  Result.map(decodeRights(row), (rights): Parsed => ({
    code: rights.company_symbol,
    kind: "rights_issue",
    exDate: rights.rightissue_exdate,
    oldShares: rights.rightissue_old,
    newShares: rights.rightissue_new,
    exercisePrice: rights.rightissue_price,
    paidOn: null,
    stockbitId: rights.rightissue_id,
  }))

const bonusOf = (row: unknown) =>
  Result.map(decodeBonus(row), (bonus): Parsed => ({
    code: bonus.company_symbol,
    kind: "bonus",
    exDate: bonus.stocksplit_exdate,
    oldShares: bonus.stocksplit_old,
    newShares: bonus.stocksplit_new,
    exercisePrice: null,
    paidOn: bonus.stocksplit_paymentdate,
    stockbitId: bonus.sahambonus_id,
  }))

// The key each list's rows sit under, and what reads one row.
const LISTS = {
  stocksplit: { key: "stocksplit", read: splitOf("split") },
  reversesplit: { key: "stock_reverse", read: splitOf("reverse_split") },
  rightissue: { key: "rightissue", read: rightsOf },
  bonus: { key: "bonus", read: bonusOf },
} as const

const decodeBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ data: Schema.Record(Schema.String, Schema.Unknown) })
  )
)
const decodeList = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))

// A stock can give bonus shares and a stock dividend on one ex-date (KLAS,
// November 2024), which one list now holds as two rows of one place in the
// table. The one of the lowest id stands for both, so each reply writes the
// same one: the exchange's previous close is from both, so the check holds it
// for an admin.
const onePerExDate = Effect.fnUntraced(function* (
  reply: number,
  actions: ReadonlyArray<Parsed>
) {
  const kept = new Map<string, Parsed>()
  for (const action of [...actions].sort(
    (a, b) => Number(a.stockbitId) - Number(b.stockbitId)
  )) {
    const place = `${action.code} ${action.exDate}`
    if (kept.has(place))
      yield* Effect.logWarning("Two bonus rows on one ex-date", {
        id: reply,
        place,
      })
    else kept.set(place, action)
  }
  return [...kept.values()]
})

// The actions a reply lists. A row without whole terms is skipped, and a
// reply without its list gives none. Either logs one warning, since the
// chart then lacks an ex-date and nothing else says so. It never carries the
// body: a row's error names the field and what it expects, not its value.
const parseBody = Effect.fnUntraced(function* ({
  id,
  type,
  body,
}: ReplyToParse) {
  const { key, read } = LISTS[type]
  const listed = decodeBody(body).pipe(
    Option.flatMap(({ data }) => decodeList(data[key]))
  )
  const rows = Option.getOrElse(listed, () => [])
  const [actions, unread] = Array.partition(rows, read)
  const first = Option.isNone(listed)
    ? `No list at data.${key}`
    : unread[0]?.message
  if (first !== undefined)
    yield* Effect.logWarning("Corporate actions not read", {
      type,
      id,
      rows: rows.length,
      unread: unread.length,
      first,
    })
  return type === "bonus" ? yield* onePerExDate(id, actions) : actions
})

const HELD: Checked = { status: "held" }

// The two closes the check compares, either missing where the Day close
// lacks it.
export interface Figures {
  readonly cumClose: number | null
  readonly previousClose: number | null
}

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// IDX sets the ex-date's previous close from the terms, rounded to a tick in
// either direction, so agreement is less than one tick of that previous
// close. A missing close holds the action.
export const verdict = Effect.fnUntraced(function* (
  terms: Terms,
  { previousClose, cumClose }: Figures
) {
  if (previousClose === null || cumClose === null) return HELD
  const factor = yield* termsFactor(terms, Option.some(cumClose))
  if (Option.isNone(factor)) return HELD
  const tick = yield* tickAt(previousClose)
  const applied: Checked =
    Math.abs(previousClose - cumClose * factor.value) < tick
      ? { status: "applied", factor: factor.value }
      : HELD
  return applied
})

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// Each action's figures from the Day close, in the order given. An ex-date
// before the newest sealed day that was never sealed, as every day before
// the first Day close, gives no previous close. An ex-date after the newest
// sealed day, or a code that hasn't traded since, waits.
export const dayCloseFigures = Effect.fnUntraced(function* (
  actions: ReadonlyArray<Terms>
) {
  if (actions.length === 0) return []
  const { newestSealed, of } = yield* readCloses(actions)
  return actions.map((action): Figures | "waiting" => {
    const closes = of(action)
    if (closes === undefined || closes.exSealed === 0)
      return newestSealed === null || action.exDate > newestSealed
        ? "waiting"
        : { cumClose: closes?.cumClose ?? null, previousClose: null }
    if (closes.tradedOn === null) return "waiting"
    return { cumClose: closes.cumClose, previousClose: closes.previousClose }
  })
})

// Each action's check against the Day close, in the order given.
const check = Effect.fnUntraced(function* (actions: ReadonlyArray<Terms>) {
  const figures = yield* dayCloseFigures(actions)
  return yield* Effect.forEach(actions, (action, index) => {
    const each = figures[index]!
    return each === "waiting"
      ? Effect.succeed<Checked>({ status: "waiting" })
      : verdict(action, each)
  })
})

// A kept reply to parse.
export interface ReplyToParse extends ReplyOrder {
  readonly type: typeof CorporateActionType.Type
  readonly body: string
}

// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// Parses one kept reply into the corporate actions table: each action it
// lists checked against the Day close, then written in one batch that reads
// nothing of the table beforehand.
export const parseReply = Effect.fnUntraced(function* (reply: ReplyToParse) {
  const actions = yield* parseBody(reply)
  if (actions.length === 0) return
  const outcomes = yield* check(actions)
  const statements = (yield* Effect.forEach(actions, (action, index) =>
    list(reply, action, outcomes[index]!)
  )).flat()
  yield* (yield* ArchiveDb).batch(statements)
})

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// Every waiting action checked again, as each seal adds a Day close.
export const checkWaitingActions = eachUnresolved("waiting", (waiting) =>
  Effect.gen(function* () {
    const outcomes = yield* check(waiting)
    const statements = (yield* Effect.forEach(waiting, (action, index) =>
      settle(action, outcomes[index]!)
    )).flat()
    if (statements.length > 0) yield* (yield* ArchiveDb).batch(statements)
  })
)
