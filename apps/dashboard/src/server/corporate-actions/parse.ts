// Kept Stockbit replies parsed into corporate actions (spec
// apinrdw/kumora#1113, issue apinrdw/kumora#1116), each checked against the
// Day close store before it applies. A reply is parsed as it is kept, and
// every kept reply can be parsed again, oldest first, to the same rows.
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
import { decodeRows, jsonChunks, type Statement } from "../d1.ts"
import { DayCloseDb } from "../day-close/db.ts"
import { CorporateActionKind } from "./store.ts"

type Kind = typeof CorporateActionKind.Type

// One corporate action's terms as Stockbit lists them.
export interface Terms {
  readonly code: StockCode
  readonly kind: Kind
  readonly exDate: WibDate
  readonly oldShares: number
  readonly newShares: number
  // A rights issue's alone.
  readonly exercisePrice: number | null
}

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

// The actions a reply lists. A row without whole terms is skipped: the
// reply stays kept, so a parser fix can read it again.
const parseBody = (type: typeof CorporateActionType.Type, body: string) => {
  const data = Option.getOrUndefined(decodeBody(body))?.data
  if (data === undefined) return []
  if (type === "stocksplit") return splits(data.stocksplit ?? [], "split")
  if (type === "reversesplit")
    return splits(data.stock_reverse ?? [], "reverse_split")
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
}

// What the check leaves an action: applied with the factor from its terms,
// held, or waiting for its ex-date's Day close. Unread: the Day close store
// lacks a close the check needs, which leaves it held until IDX's day
// summary gives it (idx-check.ts).
type Check =
  | { readonly status: "applied"; readonly factor: number }
  | { readonly status: "held" | "waiting" | "unread"; readonly factor: null }

const HELD: Check = { status: "held", factor: null }
const WAITING: Check = { status: "waiting", factor: null }
const UNREAD: Check = { status: "unread", factor: null }

// A check's outcome as stored: unread is held.
const asStored = (check: Check): Check =>
  check.status === "unread" ? HELD : check

const Closes = Schema.Struct({
  code: StockCode,
  exDate: WibDate,
  // The code's last close before the ex-date.
  cumClose: Schema.NullOr(Schema.Number),
  // The code's first Day close on or after the ex-date, and the exchange's
  // previous close on it.
  tradedOn: Schema.NullOr(WibDate),
  previousClose: Schema.NullOr(Schema.Number),
  exSealed: Schema.Number,
})

// Per action, the closes its check reads, in one statement a chunk.
const CLOSES = `SELECT a.value->>0 AS code, a.value->>1 AS exDate,
  (SELECT last FROM day_close
    WHERE code = a.value->>0 AND day < a.value->>1
    ORDER BY day DESC LIMIT 1) AS cumClose,
  (SELECT day FROM day_close
    WHERE code = a.value->>0 AND day >= a.value->>1
    ORDER BY day LIMIT 1) AS tradedOn,
  (SELECT previous_close FROM day_close
    WHERE code = a.value->>0 AND day >= a.value->>1
    ORDER BY day LIMIT 1) AS previousClose,
  EXISTS (SELECT 1 FROM sealed_days WHERE day = a.value->>1) AS exSealed
FROM json_each(?) AS a`

// The factor a price before the ex-date is multiplied by, from the terms.
const factorOf = (terms: Terms, cumClose: number) => {
  if (terms.exercisePrice === null) return terms.oldShares / terms.newShares
  if (terms.exercisePrice >= cumClose) return 1
  const terp =
    (cumClose * terms.oldShares + terms.exercisePrice * terms.newShares) /
    (terms.oldShares + terms.newShares)
  return terp / cumClose
}

// The two closes the check compares, either missing where the Day close
// store lacks it.
export interface Figures {
  readonly cumClose: number | null
  readonly previousClose: number | null
}

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// IDX sets the ex-date's previous close from the terms, rounded to a tick in
// either direction, so agreement is less than one tick of that previous
// close. A missing close leaves the action unread.
export const verdict = Effect.fnUntraced(function* (
  terms: Terms,
  figures: Figures
) {
  const { previousClose, cumClose } = figures
  if (previousClose === null || cumClose === null) return UNREAD
  const factor = factorOf(terms, cumClose)
  const tick = yield* tickAt(previousClose)
  return Math.abs(previousClose - cumClose * factor) < tick
    ? ({ status: "applied", factor } satisfies Check)
    : HELD
})

// Decision: a corporate action applies only when the exchange's previous
// close agrees (apps/dashboard/docs/adr/0192-a-corporate-action-applies-only-when-the-exchange-s-previous-close-agrees.md)
//
// What the Day close store gives an action's check. A code that didn't trade
// on its ex-date carries that previous close to its next trade. An ex-date
// before the newest sealed day that was never sealed, as every day before
// the Day close store began, gives no previous close. An ex-date after the
// newest sealed day, or a code that hasn't traded since, waits.
const figuresOf = (
  terms: Terms,
  closes: typeof Closes.Type | undefined,
  newestSealed: WibDate | null
): Figures | "waiting" => {
  if (closes === undefined || closes.exSealed === 0)
    return newestSealed === null || terms.exDate > newestSealed
      ? "waiting"
      : { cumClose: closes?.cumClose ?? null, previousClose: null }
  if (closes.tradedOn === null) return "waiting"
  return { cumClose: closes.cumClose, previousClose: closes.previousClose }
}

const NewestSealed = Schema.Struct({ day: Schema.NullOr(WibDate) })

// Each action's figures from the Day close store, in the order given.
export const dayCloseFigures = Effect.fnUntraced(function* (
  actions: ReadonlyArray<Terms>
) {
  if (actions.length === 0) return []
  const chunks = yield* jsonChunks(
    actions.map((action) => [action.code, action.exDate])
  )
  const { rows } = yield* (yield* DayCloseDb).batch([
    { sql: "SELECT max(day) AS day FROM sealed_days", params: [] },
    ...chunks.map((chunk) => ({ sql: CLOSES, params: [chunk] })),
  ])
  const [newest] = yield* decodeRows(NewestSealed)(rows[0] ?? [])
  const closes = new Map<string, typeof Closes.Type>()
  for (const chunk of rows.slice(1))
    for (const row of yield* decodeRows(Closes)(chunk))
      closes.set(`${row.code} ${row.exDate}`, row)
  return actions.map((action) =>
    figuresOf(
      action,
      closes.get(`${action.code} ${action.exDate}`),
      newest?.day ?? null
    )
  )
})

// Each action's check against the Day close store, in the order given.
const check = Effect.fnUntraced(function* (actions: ReadonlyArray<Terms>) {
  const figures = yield* dayCloseFigures(actions)
  return yield* Effect.forEach(actions, (action, index) => {
    const each = figures[index]!
    return each === "waiting"
      ? Effect.succeed(WAITING)
      : Effect.map(verdict(action, each), asStored)
  })
})

const StoredAction = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  resolvedBy: Schema.NullOr(Schema.String),
  stockbitId: Schema.NullOr(Schema.String),
  // When the reply its terms came from was received; none for a seeded row.
  sourceReceivedAt: Schema.NullOr(Schema.String),
  sourceId: Schema.NullOr(Schema.Number),
})
type StoredAction = typeof StoredAction.Type

const STORED = `SELECT a.code, a.kind, a.ex_date AS exDate,
  a.old_shares AS oldShares, a.new_shares AS newShares,
  a.exercise_price AS exercisePrice, a.resolved_by AS resolvedBy,
  a.stockbit_id AS stockbitId, r.received_at AS sourceReceivedAt,
  r.id AS sourceId
FROM corporate_action AS a
LEFT JOIN corporate_action_reply AS r ON r.id = CAST(a.source AS INTEGER)
WHERE a.code IN (SELECT value FROM json_each(?))`

const UPSERT = `INSERT INTO corporate_action
  (code, kind, ex_date, old_shares, new_shares, exercise_price, status,
   factor, source, resolved_by, stockbit_id)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
ON CONFLICT (code, kind, ex_date) DO UPDATE SET
  old_shares = excluded.old_shares, new_shares = excluded.new_shares,
  exercise_price = excluded.exercise_price, status = excluded.status,
  factor = excluded.factor, source = excluded.source, resolved_by = NULL,
  stockbit_id = excluded.stockbit_id`

const samePlace = (a: Terms, b: Terms) =>
  a.code === b.code && a.kind === b.kind && a.exDate === b.exDate

const sameTerms = (a: Terms, b: Terms) =>
  samePlace(a, b) &&
  a.oldShares === b.oldShares &&
  a.newShares === b.newShares &&
  a.exercisePrice === b.exercisePrice

// A kept reply, by what orders it among the others.
export interface ReplyToParse {
  readonly id: number
  readonly type: typeof CorporateActionType.Type
  readonly receivedAt: string
  readonly body: string
}

// Whether `stored` came from a reply newer than `reply`: then its terms
// stand.
const newerThan = (stored: StoredAction, reply: ReplyToParse) =>
  stored.sourceReceivedAt !== null &&
  stored.sourceId !== null &&
  (stored.sourceReceivedAt > reply.receivedAt ||
    (stored.sourceReceivedAt === reply.receivedAt &&
      stored.sourceId > reply.id))

// One action of `reply` against the rows it matches: the same code, kind
// and ex-date, or the same Stockbit id. A newer reply's row stands. Unchanged
// terms keep their source and an admin's resolution, and an unresolved row
// takes the check again; changed terms replace every row they match.
const record = (
  reply: ReplyToParse,
  action: Parsed,
  outcome: Check,
  stored: Array<StoredAction>
): ReadonlyArray<Statement> => {
  const matches = stored.filter(
    (row) =>
      samePlace(row, action) ||
      (row.kind === action.kind && row.stockbitId === action.stockbitId)
  )
  if (matches.some((row) => newerThan(row, reply))) return []
  const kept = matches.find((row) => sameTerms(row, action))
  const statements: Array<Statement> = matches
    .filter((row) => row !== kept && !samePlace(row, action))
    .map((row) => ({
      sql: "DELETE FROM corporate_action WHERE code = ? AND kind = ? AND ex_date = ?",
      params: [row.code, row.kind, row.exDate],
    }))
  const key = [action.code, action.kind, action.exDate]
  if (kept !== undefined)
    statements.push(
      kept.resolvedBy === null
        ? {
            sql: "UPDATE corporate_action SET status = ?, factor = ?, stockbit_id = ? WHERE code = ? AND kind = ? AND ex_date = ?",
            params: [outcome.status, outcome.factor, action.stockbitId, ...key],
          }
        : {
            sql: "UPDATE corporate_action SET stockbit_id = ? WHERE code = ? AND kind = ? AND ex_date = ?",
            params: [action.stockbitId, ...key],
          }
    )
  else
    statements.push({
      sql: UPSERT,
      params: [
        ...key,
        action.oldShares,
        action.newShares,
        action.exercisePrice,
        outcome.status,
        outcome.factor,
        String(reply.id),
        action.stockbitId,
      ],
    })
  const rest = stored.filter((row) => !matches.includes(row))
  stored.length = 0
  stored.push(...rest, {
    ...action,
    resolvedBy: kept?.resolvedBy ?? null,
    sourceReceivedAt: kept?.sourceReceivedAt ?? reply.receivedAt,
    sourceId: kept?.sourceId ?? reply.id,
  })
  return statements
}

// Parses one kept reply into the corporate actions table.
export const parseReply = Effect.fnUntraced(function* (reply: ReplyToParse) {
  const actions = parseBody(reply.type, reply.body)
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
  const statements = actions.flatMap((action, index) =>
    record(reply, action, outcomes[index]!, stored)
  )
  if (statements.length > 0) yield* archive.batch(statements)
})

const ReplyRow = Schema.Struct({
  id: Schema.Int,
  type: CorporateActionType,
  receivedAt: Schema.String,
})

// Every kept reply parsed again, oldest first, one body at a time: after a
// parser fix, or a backfill. Over the same replies it changes nothing.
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
  const statements = waiting.flatMap((action, index) => {
    const outcome = outcomes[index]!
    return outcome.status === "waiting"
      ? []
      : [
          {
            sql: "UPDATE corporate_action SET status = ?, factor = ? WHERE code = ? AND kind = ? AND ex_date = ? AND status = 'waiting'",
            params: [
              outcome.status,
              outcome.factor,
              action.code,
              action.kind,
              action.exDate,
            ],
          },
        ]
  })
  if (statements.length > 0) yield* archive.batch(statements)
})
