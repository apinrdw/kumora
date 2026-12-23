// Kept Stockbit replies parsed into corporate actions (spec
// apinrdw/kumora#1113, issue apinrdw/kumora#1116), each checked against the
// Day close before it applies. A reply is parsed as it is kept, and every
// kept reply can be parsed again, oldest first, to the same rows.
// Decision: corporate actions come from Stockbit through the relay
// (packages/relay/docs/adr/0037-corporate-actions-come-from-stockbit-through-the-relay.md)
import {
  CorporateActionType,
  StockCode,
  WibDate,
  tickAt,
} from "@workspace/relay"
import { Effect, Option, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"
import { readCloses } from "./closes.ts"
import { termsFactor } from "./factor.ts"
import {
  CorporateActionKind,
  confirmTerms,
  removeMoved,
  replaceTerms,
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

const decodeSplit = Schema.decodeUnknownOption(SplitRow)
const decodeRights = Schema.decodeUnknownOption(RightsRow)

// Each list's rows sit under its own key; any other shape lists nothing.
const Body = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      stocksplit: Schema.optional(Schema.Array(Schema.Unknown)),
      stock_reverse: Schema.optional(Schema.Array(Schema.Unknown)),
      rightissue: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  })
)
const decodeBody = Schema.decodeUnknownOption(Body)

const splits = (rows: ReadonlyArray<unknown>, kind: Kind) =>
  Effect.sync(() =>
    rows.flatMap((row): ReadonlyArray<Parsed> =>
      Option.match(decodeSplit(row), {
        onNone: () => [],
        onSome: (split) => [
          {
            code: split.company_symbol,
            kind,
            exDate: split.stocksplit_exdate,
            oldShares: split.stocksplit_old,
            newShares: split.stocksplit_new,
            exercisePrice: null,
            stockbitId: split.stocksplit_id,
          },
        ],
      })
    )
  )

// The actions a reply lists. A row without whole terms is skipped: the
// reply stays kept, so a parser fix can read it again.
const parseBody = Effect.fnUntraced(function* (
  type: typeof CorporateActionType.Type,
  body: string
) {
  const data = Option.getOrUndefined(decodeBody(body))?.data
  if (data === undefined) return []
  if (type === "stocksplit")
    return yield* splits(data.stocksplit ?? [], "split")
  if (type === "reversesplit")
    return yield* splits(data.stock_reverse ?? [], "reverse_split")
  return (data.rightissue ?? []).flatMap((row): ReadonlyArray<Parsed> =>
    Option.match(decodeRights(row), {
      onNone: () => [],
      onSome: (rights) => [
        {
          code: rights.company_symbol,
          kind: "rights_issue",
          exDate: rights.rightissue_exdate,
          oldShares: rights.rightissue_old,
          newShares: rights.rightissue_new,
          exercisePrice: rights.rightissue_price,
          stockbitId: rights.rightissue_id,
        },
      ],
    })
  )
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

// A stored action as a reply's are matched against it.
const StoredAction = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  stockbitId: Schema.NullOr(Schema.String),
  // The newest reply that listed these terms; none for a seeded row.
  confirmedAt: Schema.NullOr(Schema.String),
  confirmedId: Schema.NullOr(Schema.Number),
})
type StoredAction = typeof StoredAction.Type

const STORED = `SELECT code, kind, ex_date AS exDate, old_shares AS oldShares,
  new_shares AS newShares, exercise_price AS exercisePrice,
  stockbit_id AS stockbitId, confirmed_at AS confirmedAt,
  confirmed_id AS confirmedId
FROM corporate_action
WHERE code IN (SELECT value FROM json_each(?))`

// A kept reply to parse.
export interface ReplyToParse extends ReplyOrder {
  readonly type: typeof CorporateActionType.Type
  readonly body: string
}

// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// One action of `reply` against the rows it matches: the same code, kind
// and ex-date, or the same Stockbit id. Where a newer reply already listed
// a matching row's terms, the reply writes nothing. Unchanged terms take
// the reply as their confirmation and the check again; changed ones replace
// every row they match.
const record = Effect.fnUntraced(function* (
  reply: ReplyOrder,
  action: Parsed,
  checked: Checked,
  stored: Array<StoredAction>
) {
  const here = (row: StoredAction) =>
    row.code === action.code &&
    row.kind === action.kind &&
    row.exDate === action.exDate
  const matches = stored.filter(
    (row) =>
      here(row) ||
      (row.kind === action.kind && row.stockbitId === action.stockbitId)
  )
  const newer = matches.some(
    (row) =>
      row.confirmedAt !== null &&
      row.confirmedId !== null &&
      (row.confirmedAt > reply.receivedAt ||
        (row.confirmedAt === reply.receivedAt && row.confirmedId > reply.id))
  )
  if (newer) return []
  const unchanged = matches.some(
    (row) =>
      here(row) &&
      row.oldShares === action.oldShares &&
      row.newShares === action.newShares &&
      row.exercisePrice === action.exercisePrice
  )
  const moved = yield* Effect.forEach(
    matches.filter((row) => !here(row)),
    (row) => removeMoved(reply, row)
  )
  const written = unchanged
    ? [yield* confirmTerms(reply, action), ...(yield* settle(action, checked))]
    : [yield* replaceTerms(reply, action, checked)]
  const rest = stored.filter((row) => !matches.includes(row))
  stored.length = 0
  stored.push(...rest, {
    ...action,
    confirmedAt: reply.receivedAt,
    confirmedId: reply.id,
  })
  return [...moved, ...written]
})

// Parses one kept reply into the corporate actions table.
export const parseReply = Effect.fnUntraced(function* (reply: ReplyToParse) {
  const actions = yield* parseBody(reply.type, reply.body)
  if (actions.length === 0) return
  const archive = yield* ArchiveDb
  const [rows = []] = yield* archive.batch([
    {
      sql: STORED,
      params: [JSON.stringify([...new Set(actions.map(({ code }) => code))])],
    },
  ])
  const stored = [...(yield* decodeRows(StoredAction)(rows))]
  const outcomes = yield* check(actions)
  const statements = (yield* Effect.forEach(actions, (action, index) =>
    record(reply, action, outcomes[index]!, stored)
  )).flat()
  if (statements.length > 0) yield* archive.batch(statements)
})

const ReplyRow = Schema.Struct({
  id: Schema.Int,
  type: CorporateActionType,
  receivedAt: Schema.String,
})

// Every kept reply parsed again, oldest first, one body at a time: after a
// parser fix. Over the same replies it changes nothing.
export const parseKeptReplies = Effect.gen(function* () {
  const archive = yield* ArchiveDb
  const [rows = []] = yield* archive.batch([
    {
      sql: "SELECT id, type, received_at AS receivedAt FROM corporate_action_reply ORDER BY received_at, id",
      params: [],
    },
  ])
  for (const reply of yield* decodeRows(ReplyRow)(rows)) {
    const [bodies = []] = yield* archive.batch([
      {
        sql: "SELECT body FROM corporate_action_reply WHERE id = ?",
        params: [reply.id],
      },
    ])
    const [row] = yield* decodeRows(Schema.Struct({ body: Schema.String }))(
      bodies
    )
    if (row !== undefined) yield* parseReply({ ...reply, body: row.body })
  }
})

const WaitingRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
})

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// Every waiting action checked again, as each seal adds a Day close.
export const checkWaitingActions = Effect.gen(function* () {
  const archive = yield* ArchiveDb
  const [rows = []] = yield* archive.batch([
    {
      sql: "SELECT code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice FROM corporate_action WHERE status = 'waiting' AND resolved_by IS NULL",
      params: [],
    },
  ])
  const waiting = yield* decodeRows(WaitingRow)(rows)
  const outcomes = yield* check(waiting)
  const statements = (yield* Effect.forEach(waiting, (action, index) =>
    settle(action, outcomes[index]!)
  )).flat()
  if (statements.length > 0) yield* archive.batch(statements)
})
