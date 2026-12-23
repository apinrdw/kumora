// The corporate actions store (spec apinrdw/kumora#1113): each parsed
// split, reverse split and rights issue, in ArchiveDb's corporate_action
// table (archive-migrations/0016_corporate_actions.sql), beside the kept
// Stockbit replies they come from, which nothing rebuilds.
import type { StockCode } from "@workspace/relay"
import { WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"

export const CorporateActionKind = Schema.Literals([
  "split",
  "reverse_split",
  "rights_issue",
])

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
// `upTo`, by ex-date. A dismissed one, or one of another status, is left
// out: it neither adjusts nor marks.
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
