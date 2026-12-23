// The Corporate actions admin page (spec apinrdw/kumora#1113, "Admin page"):
// every corporate action, newest ex-date first, and what an admin may do to
// one. A held action takes the factor from Stockbit's terms or the
// close-derived one, or is dismissed; an applied one is dismissed; a
// dismissed one is restored. Each records its factor's basis and the admin.
// The Broker inventory read (../broker-totals/inventory.ts) applies the
// stored factor of an applied action at once.
import { StockCode, WibDate } from "@workspace/relay"
import { Conflict, NotFound } from "@workspace/server"
import { Effect, Option, Schema } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import { ArchiveDb } from "@/server/archive/archive-db"
import type { ArchiveState } from "@/server/archive/archive-status"
import { Auth } from "@/server/auth/auth"
import { decide, type Action } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import { CorporateActionKind } from "@/server/corporate-actions/store"
import {
  closeFactor,
  termsFactor,
  type FactorTerms,
} from "@/server/corporate-actions/factor"
import { DayCloseDb } from "@/server/day-close/db"

const PATH = "/admin/corporate-actions" satisfies keyof FileRoutesByFullPath

// The basis of an action's factor: Stockbit's terms, or the Day close's
// previous close on the ex-date over the cum close.
const FactorBasis = Schema.Literals(["terms", "close"])

const CorporateActionRow = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
  oldShares: Schema.Number,
  newShares: Schema.Number,
  exercisePrice: Schema.NullOr(Schema.Number),
  // applied, held or dismissed, or a word the parse adds later
  // (apinrdw/kumora#1116), which the page shows as it is.
  status: Schema.String,
  factor: Schema.NullOr(Schema.Number),
  factorBasis: Schema.NullOr(FactorBasis),
  // The admin's email, none for the parse's own status.
  resolvedBy: Schema.NullOr(Schema.String),
})
export type CorporateActionRow = typeof CorporateActionRow.Type

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(CorporateActionRow))

const COLUMNS =
  "code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice, status, factor, factor_basis AS factorBasis, resolved_by AS resolvedBy"

// One corporate action, by the table's key.
export const CorporateActionKey = Schema.Struct({
  code: StockCode,
  kind: CorporateActionKind,
  exDate: WibDate,
})
export type CorporateActionKey = typeof CorporateActionKey.Type

// An admin, read past the cookie cache; anyone else gets the page's refusal.
// The admin's email.
const authorize = Effect.fnUntraced(function* (
  headers: Headers,
  action: Extract<Action, `admin.${string}-corporate-action${string}`>
) {
  const session = yield* (yield* Auth).getSession(headers, { fresh: true })
  const decision = yield* decide(yield* accountOf(session), action, {
    feature: "admin",
  })
  if (decision._tag === "Deny" || session === null)
    return yield* refusal(
      decision._tag === "Deny" ? decision.reason : "sign-in",
      PATH
    )
  return session.user.email
})

// What the corporate actions ask of an admin: a held one needs attention,
// one the parse still waits on waits.
const stateOf = (rows: ReadonlyArray<CorporateActionRow>): ArchiveState =>
  rows.length === 0
    ? "nothing-archived"
    : rows.some(({ status }) => status === "held")
      ? "needs-attention"
      : rows.every(
            ({ status }) => status === "applied" || status === "dismissed"
          )
        ? "current"
        : "waiting"

export const corporateActionsPage = Effect.fn("corporateActionsPage")(
  function* (headers: Headers) {
    yield* authorize(headers, "admin.view-corporate-actions")
    const [rows] = yield* (yield* ArchiveDb).batch([
      {
        sql: `SELECT ${COLUMNS} FROM corporate_action ORDER BY ex_date DESC, code, kind`,
        params: [],
      },
    ])
    const actions = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
    return {
      state: stateOf(actions),
      held: actions.filter(({ status }) => status === "held").length,
      actions,
    }
  }
)

const keyParams = ({ code, kind, exDate }: CorporateActionKey) => [
  code,
  kind,
  exDate,
]

const KEY = "code = ? AND kind = ? AND ex_date = ?"

const readAction = Effect.fnUntraced(function* (key: CorporateActionKey) {
  const [rows] = yield* (yield* ArchiveDb).batch([
    {
      sql: `SELECT ${COLUMNS} FROM corporate_action WHERE ${KEY}`,
      params: keyParams(key),
    },
  ])
  const [row] = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
  if (row === undefined)
    return yield* new NotFound({ message: "No such corporate action." })
  return row
})

// Writes `set` where the action still has one of `from`, and returns it as
// written. A status another admin changed meanwhile answers a Conflict.
const update = Effect.fnUntraced(function* (
  key: CorporateActionKey,
  from: ReadonlyArray<string>,
  set: { readonly sql: string; readonly params: ReadonlyArray<string | number> }
) {
  const [rows] = yield* (yield* ArchiveDb).batch([
    {
      sql: `UPDATE corporate_action SET ${set.sql} WHERE ${KEY} AND status IN (${from.map(() => "?").join(", ")}) RETURNING ${COLUMNS}`,
      params: [...set.params, ...keyParams(key), ...from],
    },
  ])
  const [row] = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
  if (row === undefined)
    return yield* new Conflict({
      message: "This corporate action changed meanwhile. Reload the page.",
    })
  return row
})

// The action's status when it isn't one of `from`, as a Conflict naming it.
const requireStatus = Effect.fnUntraced(function* (
  row: CorporateActionRow,
  from: ReadonlyArray<string>,
  what: string
) {
  if (!from.includes(row.status))
    return yield* new Conflict({
      message: `${what} This one is ${row.status}.`,
    })
})

const firstNumber = (
  rows: ReadonlyArray<Record<string, unknown>> | undefined
) =>
  Option.fromNullishOr(rows?.[0]?.figure).pipe(
    Option.filter((figure): figure is number => typeof figure === "number")
  )

// The code's cum close, its last Day close before the ex-date, and the
// exchange's previous close on the ex-date itself.
const closesAround = Effect.fnUntraced(function* ({
  code,
  exDate,
}: CorporateActionKey) {
  const [cum, previous] = yield* (yield* DayCloseDb)
    .batch([
      {
        sql: "SELECT last AS figure FROM day_close WHERE code = ? AND day < ? ORDER BY day DESC LIMIT 1",
        params: [code, exDate],
      },
      {
        sql: "SELECT previous_close AS figure FROM day_close WHERE code = ? AND day = ?",
        params: [code, exDate],
      },
    ])
    .pipe(Effect.map(({ rows }) => rows))
  return { cumClose: firstNumber(cum), previousClose: firstNumber(previous) }
})

const termsOf = (row: CorporateActionRow): FactorTerms =>
  row.kind === "rights_issue"
    ? {
        kind: row.kind,
        oldShares: row.oldShares,
        newShares: row.newShares,
        exercisePrice: row.exercisePrice ?? 0,
      }
    : { kind: row.kind, oldShares: row.oldShares, newShares: row.newShares }

const HELD_ONLY = "Only a held corporate action takes a factor."

const apply = Effect.fnUntraced(function* (
  headers: Headers,
  key: CorporateActionKey,
  basis: typeof FactorBasis.Type
) {
  const admin = yield* authorize(headers, "admin.resolve-corporate-action")
  const row = yield* readAction(key)
  yield* requireStatus(row, ["held"], HELD_ONLY)
  const { cumClose, previousClose } = yield* closesAround(key)
  const factor =
    basis === "terms"
      ? termsFactor(termsOf(row), cumClose)
      : closeFactor(previousClose, cumClose)
  if (Option.isNone(factor))
    return yield* new Conflict({
      message:
        basis === "terms"
          ? "No Day close before the ex-date gives this rights issue a cum close."
          : "The Day close has no previous close on the ex-date, or no close before it.",
    })
  return yield* update(key, ["held"], {
    sql: "status = 'applied', factor = ?, factor_basis = ?, resolved_by = ?",
    params: [factor.value, basis, admin],
  })
})

export const applyTermsFactor = Effect.fn("applyTermsFactor")(function* (
  headers: Headers,
  key: CorporateActionKey
) {
  return yield* apply(headers, key, "terms")
})

export const applyCloseFactor = Effect.fn("applyCloseFactor")(function* (
  headers: Headers,
  key: CorporateActionKey
) {
  return yield* apply(headers, key, "close")
})

// A dismissed action keeps its factor and basis, so a restore applies them
// again.
export const dismissCorporateAction = Effect.fn("dismissCorporateAction")(
  function* (headers: Headers, key: CorporateActionKey) {
    const admin = yield* authorize(headers, "admin.resolve-corporate-action")
    const row = yield* readAction(key)
    const from = ["held", "applied"]
    yield* requireStatus(
      row,
      from,
      "Only a held or applied corporate action is dismissed."
    )
    return yield* update(key, from, {
      sql: "status = 'dismissed', resolved_by = ?",
      params: [admin],
    })
  }
)

// Back to applied with the factor it had when one was applied by a basis,
// else back to held.
export const restoreCorporateAction = Effect.fn("restoreCorporateAction")(
  function* (headers: Headers, key: CorporateActionKey) {
    const admin = yield* authorize(headers, "admin.resolve-corporate-action")
    const row = yield* readAction(key)
    const from = ["dismissed"]
    yield* requireStatus(
      row,
      from,
      "Only a dismissed corporate action is restored."
    )
    return yield* update(key, from, {
      sql: "status = CASE WHEN factor_basis IS NOT NULL AND factor IS NOT NULL THEN 'applied' ELSE 'held' END, resolved_by = ?",
      params: [admin],
    })
  }
)
