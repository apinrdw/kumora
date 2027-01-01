// The corporate actions store (spec apinrdw/kumora#1113): each parsed
// split, reverse split, rights issue and bonus issue, in ArchiveDb's
// corporate_action table (archive-migrations/0016_corporate_actions.sql),
// beside the kept Stockbit replies they come from, which nothing rebuilds.
//
// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// Three writers change a row, and every statement any of them runs is built
// here:
// - The parse owns the terms, the source and the confirmation, the newest
//   reply that listed the terms. A reply older than the confirmation of a
//   row it matches, at its place or by its Stockbit id, writes nothing. One
//   that lists the same terms moves the confirmation alone. One that
//   changes them replaces the row whole, an admin's resolution with it. It
//   decides inside its batch, never from a read made before it.
// - A check owns the status and factor of a row no admin resolved, on the
//   terms it read and only forward: waiting, then held, then applied.
// - An admin owns the status, factor and basis from then on, while the row
//   is still the one the page showed: every click names the row it saw.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { ShareSplit } from "@/domain/share-splits"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows, type Statement } from "../d1.ts"
import {
  CorporateActionKind,
  CorporateActionStatus,
  FactorBasis,
} from "./action.ts"

// One corporate action's terms as Stockbit lists them.
export interface Terms {
  readonly code: StockCode
  readonly kind: typeof CorporateActionKind.Type
  readonly exDate: WibDate
  readonly oldShares: number
  readonly newShares: number
  // A rights issue's alone.
  readonly exercisePrice: number | null
  // The day bonus shares are paid out; theirs alone.
  readonly paidOn: WibDate | null
}

// A stored corporate action, as the admin page lists it.
export const CorporateActionRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  paidOn: Schema.NullOr(WibDate),
  status: CorporateActionStatus,
  factor: Schema.NullOr(Schema.Number),
  factorBasis: Schema.NullOr(FactorBasis),
  // The admin's email, none for a check's own status.
  resolvedBy: Schema.NullOr(Schema.String),
})
export type CorporateActionRow = typeof CorporateActionRow.Type

export const ROW_COLUMNS =
  "code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice, paid_on AS paidOn, status, factor, factor_basis AS factorBasis, resolved_by AS resolvedBy"

// An action a read of the code's days marks: applied with its factor, or
// held, which applies nothing.
const MarkedAction = Schema.Union([
  Schema.Struct({
    kind: CorporateActionKind,
    exDate: WibDate,
    oldShares: Schema.Number,
    newShares: Schema.Number,
    status: CorporateActionStatus.pick(["applied"]),
    factor: Schema.Number,
  }),
  Schema.Struct({
    kind: CorporateActionKind,
    exDate: WibDate,
    oldShares: Schema.Number,
    newShares: Schema.Number,
    status: CorporateActionStatus.pick(["held"]),
  }),
])
const decodeMarked = Schema.decodeUnknownEffect(Schema.Array(MarkedAction))

// `code`'s applied and held corporate actions with an ex-date at or before
// `upTo`, by ex-date. A dismissed or waiting one is left out: it neither
// adjusts nor marks.
export const readMarkedActions = Effect.fnUntraced(function* (
  code: StockCode,
  upTo: WibDate
) {
  const [rows] = yield* (yield* ArchiveDb).batch([
    {
      sql: "SELECT kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, status, factor FROM corporate_action WHERE code = ? AND ex_date <= ? AND status IN ('applied', 'held') ORDER BY ex_date, kind",
      params: [code, upTo],
    },
  ])
  return yield* decodeMarked(
    (rows ?? []).map(({ factor, ...row }) =>
      row.status === "applied" ? { ...row, factor } : row
    )
  ).pipe(Effect.orDie)
})

const decodeSplits = Schema.decodeUnknownEffect(Schema.Array(ShareSplit))

// The most splits a read takes, of the few dozen IDX has in a year. Nothing
// caps the table, so LIMIT does, and what it cuts is the oldest.
export const MAX_SPLITS = 1000

const SPLITS_SQL = {
  sql: "SELECT code, ex_date AS exDate, CASE status WHEN 'applied' THEN factor END AS factor, CASE WHEN status = 'applied' AND factor_basis IS NOT 'close' THEN factor END AS shareFactor, paid_on AS paidOn FROM corporate_action WHERE kind IN ('split', 'reverse_split', 'bonus') AND status IN ('applied', 'held') ORDER BY ex_date DESC, code LIMIT ?",
  params: [MAX_SPLITS],
  // Its row budget (holdings/investor-harbor-schema.ts, `Budgeted`).
  rows: MAX_SPLITS,
}

// Every stock's applied and held splits, reverse splits and bonus shares,
// newest first, for what reads KSEI's lists of many stocks. A rights issue
// leaves a holder's shares alone.
export const readSplits = Effect.gen(function* () {
  const [rows = []] = yield* (yield* ArchiveDb).batch([SPLITS_SQL])
  return yield* decodeSplits(rows).pipe(Effect.orDie)
})

// `code`'s own.
export const readSplitsOf = (code: StockCode) =>
  Effect.map(readSplits, (splits) =>
    splits.filter((split) => split.code === code)
  )

// The basis of the factor a check applies.
const TERMS: typeof FactorBasis.Type = "terms"

// The row at the terms' place while it still holds these terms: a write
// computed from terms a reply has since replaced changes nothing.
const THESE_TERMS =
  "code = ? AND kind = ? AND ex_date = ? AND old_shares = ? AND new_shares = ? AND exercise_price IS ? AND paid_on IS ?"

// A kept reply, by what orders it among the others: when the relay received
// it, then its id.
export interface ReplyOrder {
  readonly id: number
  readonly receivedAt: string
}

// What a check finds of an action's terms: applied with the factor from
// them, held, or still waiting for its ex-date's Day close.
type Status = typeof CorporateActionStatus.Type
export type Checked =
  | { readonly status: Extract<Status, "applied">; readonly factor: number }
  | { readonly status: Extract<Status, "held" | "waiting"> }

// The parse's statements number one listed action's parameters alike:
// ?1 code, ?2 kind, ?3 ex-date, ?4 Stockbit's id, ?5 and ?6 when the reply
// was received and its id, ?7 old shares, ?8 new shares, ?9 exercise price,
// ?10 payout day, then what a replaced row takes: ?11 status, ?12 factor, ?13
// its basis, ?14 source.
//
// Whether the reply is the newest to list the action: no row it matches,
// the one at its place or the one that carries its Stockbit id at another
// ex-date, was confirmed by a newer reply.
const NEWEST = `NOT EXISTS (
  SELECT 1 FROM corporate_action AS newer
  WHERE ((newer.code = ?1 AND newer.kind = ?2 AND newer.ex_date = ?3)
      OR (newer.kind = ?2 AND newer.stockbit_id = ?4))
    AND (newer.confirmed_at, newer.confirmed_id) > (?5, ?6))`

// The row Stockbit's id sits on at another ex-date goes: the reply moved
// the action to this one.
const REMOVE_MOVED = `DELETE FROM corporate_action
WHERE kind = ?2 AND stockbit_id = ?4 AND (code, ex_date) <> (?1, ?3)
  AND ${NEWEST}`

// The row that holds these terms takes the reply as its confirmation, and
// nothing else.
const CONFIRM = `UPDATE corporate_action
SET confirmed_at = ?5, confirmed_id = ?6, stockbit_id = ?4
WHERE code = ?1 AND kind = ?2 AND ex_date = ?3 AND old_shares = ?7
  AND new_shares = ?8 AND exercise_price IS ?9 AND paid_on IS ?10
  AND ${NEWEST}`

// Terms the reply gives for the first time or changes: the row at their
// place, whole, with no admin's resolution. A row that holds them already
// is left as CONFIRM wrote it.
const REPLACE = `INSERT INTO corporate_action
  (code, kind, ex_date, old_shares, new_shares, exercise_price, paid_on, status,
   factor, factor_basis, source, resolved_by, stockbit_id, confirmed_at,
   confirmed_id)
SELECT ?1, ?2, ?3, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, NULL, ?4, ?5, ?6
WHERE ${NEWEST}
ON CONFLICT (code, kind, ex_date) DO UPDATE SET
  old_shares = excluded.old_shares, new_shares = excluded.new_shares,
  exercise_price = excluded.exercise_price, paid_on = excluded.paid_on,
  status = excluded.status,
  factor = excluded.factor, factor_basis = excluded.factor_basis,
  source = excluded.source, resolved_by = NULL,
  stockbit_id = excluded.stockbit_id, confirmed_at = excluded.confirmed_at,
  confirmed_id = excluded.confirmed_id
WHERE (corporate_action.old_shares, corporate_action.new_shares)
    <> (excluded.old_shares, excluded.new_shares)
  OR corporate_action.exercise_price IS NOT excluded.exercise_price
  OR corporate_action.paid_on IS NOT excluded.paid_on`

// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// The parse's whole write of one action `reply` lists, for one batch with
// the reply's others. Nothing is read first: each statement decides in its
// own WHERE, over the rows as they stand when the batch runs, so a parse of
// another reply that ran since this one began changes what these write, not
// whether they agree. A reply that isn't the newest to list the action
// writes nothing. The newest removes the row its Stockbit id sat on at
// another ex-date, confirms the row that holds its terms and settles it as
// `checked` found, or replaces the row at its place.
export const list = (
  reply: ReplyOrder,
  action: Terms & { readonly stockbitId: string },
  checked: Checked
): Effect.Effect<ReadonlyArray<Statement>> =>
  Effect.gen(function* () {
    const params = [
      action.code,
      action.kind,
      action.exDate,
      action.stockbitId,
      reply.receivedAt,
      reply.id,
      action.oldShares,
      action.newShares,
      action.exercisePrice,
      action.paidOn,
      checked.status,
      checked.status === "applied" ? checked.factor : null,
      checked.status === "applied" ? TERMS : null,
      String(reply.id),
    ]
    return [
      { sql: REMOVE_MOVED, params: params.slice(0, 6) },
      { sql: CONFIRM, params: params.slice(0, 10) },
      ...(yield* settle(action, checked, reply)),
      { sql: REPLACE, params },
    ]
  })

// A check's write: `checked` over the row no admin resolved while it holds
// these terms, and only forward, so a held action is never set waiting and
// an applied one never held. The check a reply's parse made settles the row
// only while `confirmedBy`, that reply, is its confirmation.
export const settle = (
  terms: Terms,
  checked: Checked,
  confirmedBy?: ReplyOrder
): Effect.Effect<ReadonlyArray<Statement>> =>
  Effect.sync(() => {
    if (checked.status === "waiting") return []
    const row = `${THESE_TERMS} AND resolved_by IS NULL${
      confirmedBy === undefined
        ? ""
        : " AND confirmed_at = ? AND confirmed_id = ?"
    }`
    const where = [
      terms.code,
      terms.kind,
      terms.exDate,
      terms.oldShares,
      terms.newShares,
      terms.exercisePrice,
      terms.paidOn,
      ...(confirmedBy === undefined
        ? []
        : [confirmedBy.receivedAt, confirmedBy.id]),
    ]
    return [
      checked.status === "applied"
        ? {
            sql: `UPDATE corporate_action SET status = 'applied', factor = ?, factor_basis = ? WHERE ${row} AND status IN ('waiting', 'held')`,
            params: [checked.factor, TERMS, ...where],
          }
        : {
            sql: `UPDATE corporate_action SET status = 'held' WHERE ${row} AND status = 'waiting'`,
            params: where,
          },
    ]
  })

const UnresolvedRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  paidOn: Schema.NullOr(WibDate),
})

// The most actions a check holds at once.
export const CHECK_PAGE = 200

// Runs `each` over every action of `status` no admin resolved, a page at a
// time in the table's key order, so a check holds CHECK_PAGE of them however
// many are stored. `each` may change the status of its page's rows.
export const eachUnresolved = <E, R>(
  status: Extract<typeof CorporateActionStatus.Type, "waiting" | "held">,
  each: (page: ReadonlyArray<Terms>) => Effect.Effect<void, E, R>
) =>
  Effect.gen(function* () {
    const archive = yield* ArchiveDb
    // The key of the last action read, before every key at first.
    let after: ReadonlyArray<string> = ["", "", ""]
    for (;;) {
      const [rows = []] = yield* archive.batch([
        {
          sql: "SELECT code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice, paid_on AS paidOn FROM corporate_action WHERE status = ? AND resolved_by IS NULL AND (code, kind, ex_date) > (?, ?, ?) ORDER BY code, kind, ex_date LIMIT ?",
          params: [status, ...after, CHECK_PAGE],
        },
      ])
      const page = yield* decodeRows(UnresolvedRow)(rows)
      const last = page.at(-1)
      if (last === undefined) return
      yield* each(page)
      if (page.length < CHECK_PAGE) return
      after = [last.code, last.kind, last.exDate]
    }
  })

// What an admin does to an action: apply a factor to a held one, dismiss a
// held or applied one, or restore a dismissed one to what it was, applied
// when it carries a factor and its basis.
export type Resolution =
  | {
      readonly to: "applied"
      readonly factor: number
      readonly basis: typeof FactorBasis.Type
    }
  | { readonly to: "dismissed" | "restored" }

const RESOLVE = {
  applied: {
    from: ["held"],
    set: "status = 'applied', factor = ?, factor_basis = ?",
  },
  dismissed: { from: ["held", "applied"], set: "status = 'dismissed'" },
  restored: {
    from: ["dismissed"],
    set: "status = CASE WHEN factor_basis IS NOT NULL AND factor IS NOT NULL THEN 'applied' ELSE 'held' END",
  },
} as const satisfies Record<
  Resolution["to"],
  { from: ReadonlyArray<Status>; set: string }
>

// The statuses an action takes `to` from.
export const resolvableFrom = (
  to: Resolution["to"]
): Effect.Effect<ReadonlyArray<Status>> => Effect.succeed(RESOLVE[to].from)

// The row while it is still the one the Corporate actions page showed the
// admin: its terms, status, factor, basis and resolver.
const AS_SEEN = `${THESE_TERMS} AND status = ? AND factor IS ? AND factor_basis IS ? AND resolved_by IS ?`

// An admin's write: `resolution` over the row while it is still the one the
// admin `seen` and holds a status the resolution takes, returning the row
// as written, none when a reply, a check or another admin changed it since
// the page showed it.
export const resolve = (
  seen: CorporateActionRow,
  resolution: Resolution,
  admin: string
): Effect.Effect<Statement> =>
  Effect.sync(() => {
    const { from, set } = RESOLVE[resolution.to]
    return {
      sql: `UPDATE corporate_action SET ${set}, resolved_by = ? WHERE ${AS_SEEN} AND status IN (${from.map(() => "?").join(", ")}) RETURNING ${ROW_COLUMNS}`,
      params: [
        ...(resolution.to === "applied"
          ? [resolution.factor, resolution.basis]
          : []),
        admin,
        seen.code,
        seen.kind,
        seen.exDate,
        seen.oldShares,
        seen.newShares,
        seen.exercisePrice,
        seen.paidOn,
        seen.status,
        seen.factor,
        seen.factorBasis,
        seen.resolvedBy,
        ...from,
      ],
    }
  })
