// The corporate actions store (spec apinrdw/kumora#1113): each parsed
// split, reverse split and rights issue, in ArchiveDb's corporate_action
// table (archive-migrations/0016_corporate_actions.sql), beside the kept
// Stockbit replies they come from, which nothing rebuilds.
//
// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// Three writers change a row, and every statement any of them runs is built
// here:
// - The parse owns the terms, the source and the confirmation, the newest
//   reply that listed the terms. A reply older than the confirmation writes
//   nothing. One that lists the same terms moves the confirmation alone.
//   One that changes them replaces the row whole, an admin's resolution
//   with it.
// - A check owns the status and factor of a row no admin resolved, on the
//   terms it read and only forward: waiting, then held, then applied.
// - An admin owns the status, factor and basis from then on, on the terms
//   the admin saw.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import type { Statement } from "../d1.ts"

export const CorporateActionKind = Schema.Literals([
  "split",
  "reverse_split",
  "rights_issue",
])

// Applied: it adjusts. Held: it disagrees with the exchange's previous
// close, or a close is missing. Waiting: its ex-date isn't sealed yet.
// Dismissed: an admin's alone.
const CorporateActionStatus = Schema.Literals([
  "applied",
  "held",
  "waiting",
  "dismissed",
])
type CorporateActionStatus = typeof CorporateActionStatus.Type

// Where an applied action's factor comes from: Stockbit's terms, or the
// exchange's previous close on the ex-date over the cum close.
const FactorBasis = Schema.Literals(["terms", "close"])
export type FactorBasis = typeof FactorBasis.Type

// One corporate action's terms as Stockbit lists them.
export interface Terms {
  readonly code: StockCode
  readonly kind: typeof CorporateActionKind.Type
  readonly exDate: WibDate
  readonly oldShares: number
  readonly newShares: number
  // A rights issue's alone.
  readonly exercisePrice: number | null
}

// A stored corporate action, as the admin page lists it.
export const CorporateActionRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  status: CorporateActionStatus,
  factor: Schema.NullOr(Schema.Number),
  factorBasis: Schema.NullOr(FactorBasis),
  // The admin's email, none for a check's own status.
  resolvedBy: Schema.NullOr(Schema.String),
})
export type CorporateActionRow = typeof CorporateActionRow.Type

export const ROW_COLUMNS =
  "code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice, status, factor, factor_basis AS factorBasis, resolved_by AS resolvedBy"

// An action a read of the code's days marks: applied with its factor, or
// held, which applies nothing.
const MarkedAction = Schema.Union([
  Schema.Struct({
    kind: CorporateActionKind,
    exDate: WibDate,
    oldShares: Schema.Number,
    newShares: Schema.Number,
    status: Schema.Literal("applied"),
    factor: Schema.Number,
  }),
  Schema.Struct({
    kind: CorporateActionKind,
    exDate: WibDate,
    oldShares: Schema.Number,
    newShares: Schema.Number,
    status: Schema.Literal("held"),
  }),
])
export type MarkedAction = typeof MarkedAction.Type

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

const PLACE = "code = ? AND kind = ? AND ex_date = ?"
// The row at the terms' place while it still holds these terms: a write
// computed from terms a reply has since replaced changes nothing.
const THESE_TERMS = `${PLACE} AND old_shares = ? AND new_shares = ? AND exercise_price IS ?`
// Whether the row's confirmation is no newer than the reply named after it.
const NOT_NEWER =
  "(confirmed_at IS NULL OR (confirmed_at, confirmed_id) <= (?, ?))"

// A kept reply, by what orders it among the others: when the relay received
// it, then its id.
export interface ReplyOrder {
  readonly id: number
  readonly receivedAt: string
}

// What a check finds of an action's terms: applied with the factor from
// them, held, or still waiting for its ex-date's Day close.
export type Checked =
  | { readonly status: "applied"; readonly factor: number }
  | { readonly status: "held" | "waiting" }

// The parse's write of terms `reply` gives for the first time or changes:
// the row at their place, whole, as `checked` leaves it, with no admin's
// resolution.
export const replaceTerms = (
  reply: ReplyOrder,
  action: Terms & { readonly stockbitId: string },
  checked: Checked
): Effect.Effect<Statement> =>
  Effect.succeed({
    sql: `INSERT INTO corporate_action
  (code, kind, ex_date, old_shares, new_shares, exercise_price, status,
   factor, factor_basis, source, resolved_by, stockbit_id, confirmed_at,
   confirmed_id)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
ON CONFLICT (code, kind, ex_date) DO UPDATE SET
  old_shares = excluded.old_shares, new_shares = excluded.new_shares,
  exercise_price = excluded.exercise_price, status = excluded.status,
  factor = excluded.factor, factor_basis = excluded.factor_basis,
  source = excluded.source, resolved_by = NULL,
  stockbit_id = excluded.stockbit_id, confirmed_at = excluded.confirmed_at,
  confirmed_id = excluded.confirmed_id
WHERE corporate_action.confirmed_at IS NULL
  OR (corporate_action.confirmed_at, corporate_action.confirmed_id)
    <= (excluded.confirmed_at, excluded.confirmed_id)`,
    params: [
      action.code,
      action.kind,
      action.exDate,
      action.oldShares,
      action.newShares,
      action.exercisePrice,
      checked.status,
      checked.status === "applied" ? checked.factor : null,
      checked.status === "applied" ? "terms" : null,
      String(reply.id),
      action.stockbitId,
      reply.receivedAt,
      reply.id,
    ],
  })

// The parse's write of terms `reply` lists again, unchanged: the
// confirmation moves to it, and nothing else.
export const confirmTerms = (
  reply: ReplyOrder,
  action: Terms & { readonly stockbitId: string }
): Effect.Effect<Statement> =>
  Effect.succeed({
    sql: `UPDATE corporate_action SET confirmed_at = ?, confirmed_id = ?, stockbit_id = ? WHERE ${THESE_TERMS} AND ${NOT_NEWER}`,
    params: [
      reply.receivedAt,
      reply.id,
      action.stockbitId,
      action.code,
      action.kind,
      action.exDate,
      action.oldShares,
      action.newShares,
      action.exercisePrice,
      reply.receivedAt,
      reply.id,
    ],
  })

// The parse's removal of the row `reply` moved to another ex-date.
export const removeMoved = (
  reply: ReplyOrder,
  row: Pick<Terms, "code" | "kind" | "exDate">
): Effect.Effect<Statement> =>
  Effect.succeed({
    sql: `DELETE FROM corporate_action WHERE ${PLACE} AND ${NOT_NEWER}`,
    params: [row.code, row.kind, row.exDate, reply.receivedAt, reply.id],
  })

// A check's write: `checked` over the row no admin resolved while it holds
// these terms, and only forward, so a held action is never set waiting and
// an applied one never held.
export const settle = (
  terms: Terms,
  checked: Checked
): Effect.Effect<ReadonlyArray<Statement>> =>
  Effect.sync(() => {
    if (checked.status === "waiting") return []
    const where = [
      terms.code,
      terms.kind,
      terms.exDate,
      terms.oldShares,
      terms.newShares,
      terms.exercisePrice,
    ]
    return [
      checked.status === "applied"
        ? {
            sql: `UPDATE corporate_action SET status = 'applied', factor = ?, factor_basis = 'terms' WHERE ${THESE_TERMS} AND resolved_by IS NULL AND status IN ('waiting', 'held')`,
            params: [checked.factor, ...where],
          }
        : {
            sql: `UPDATE corporate_action SET status = 'held' WHERE ${THESE_TERMS} AND resolved_by IS NULL AND status = 'waiting'`,
            params: where,
          },
    ]
  })

// What an admin does to an action: apply a factor to a held one, dismiss a
// held or applied one, or restore a dismissed one to what it was, applied
// when it carries a factor and its basis.
export type Resolution =
  | {
      readonly to: "applied"
      readonly factor: number
      readonly basis: FactorBasis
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
  { from: ReadonlyArray<CorporateActionStatus>; set: string }
>

// The statuses an action takes `to` from.
export const resolvableFrom = (
  to: Resolution["to"]
): Effect.Effect<ReadonlyArray<CorporateActionStatus>> =>
  Effect.succeed(RESOLVE[to].from)

// An admin's write: `resolution` over the row while it holds the terms the
// admin saw and a status the resolution takes, returning the row as
// written, none when it changed meanwhile.
export const resolve = (
  terms: Terms,
  resolution: Resolution,
  admin: string
): Effect.Effect<Statement> =>
  Effect.sync(() => {
    const { from, set } = RESOLVE[resolution.to]
    return {
      sql: `UPDATE corporate_action SET ${set}, resolved_by = ? WHERE ${THESE_TERMS} AND status IN (${from.map(() => "?").join(", ")}) RETURNING ${ROW_COLUMNS}`,
      params: [
        ...(resolution.to === "applied"
          ? [resolution.factor, resolution.basis]
          : []),
        admin,
        terms.code,
        terms.kind,
        terms.exDate,
        terms.oldShares,
        terms.newShares,
        terms.exercisePrice,
        ...from,
      ],
    }
  })
