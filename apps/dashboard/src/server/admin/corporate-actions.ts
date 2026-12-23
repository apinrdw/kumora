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
import { readCloses } from "@/server/corporate-actions/closes"
import { closeFactor, termsFactor } from "@/server/corporate-actions/factor"
import {
  CorporateActionKind,
  CorporateActionRow,
  ROW_COLUMNS,
  resolvableFrom,
  resolve,
  type FactorBasis,
  type Resolution,
} from "@/server/corporate-actions/store"

const PATH = "/admin/corporate-actions" satisfies keyof FileRoutesByFullPath

export type { CorporateActionRow }

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(CorporateActionRow))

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
        sql: `SELECT ${ROW_COLUMNS} FROM corporate_action ORDER BY ex_date DESC, code, kind`,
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

const readAction = Effect.fnUntraced(function* (key: CorporateActionKey) {
  const [rows] = yield* (yield* ArchiveDb).batch([
    {
      sql: `SELECT ${ROW_COLUMNS} FROM corporate_action WHERE code = ? AND kind = ? AND ex_date = ?`,
      params: [key.code, key.kind, key.exDate],
    },
  ])
  const [row] = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
  if (row === undefined)
    return yield* new NotFound({ message: "No such corporate action." })
  return row
})

// A Conflict naming the action's status when `to` doesn't take it.
const requireTakes = Effect.fnUntraced(function* (
  row: CorporateActionRow,
  to: Resolution["to"],
  what: string
) {
  if (!(yield* resolvableFrom(to)).includes(row.status))
    return yield* new Conflict({
      message: `${what} This one is ${row.status}.`,
    })
})

// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// Writes `resolution` over the action as the admin saw it, and returns it as
// written. A status or terms that changed between the read and the write
// answer a Conflict.
const write = Effect.fnUntraced(function* (
  row: CorporateActionRow,
  resolution: Resolution,
  admin: string
) {
  const [rows] = yield* (yield* ArchiveDb).batch([
    yield* resolve(row, resolution, admin),
  ])
  const [written] = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
  if (written === undefined)
    return yield* new Conflict({
      message: "This corporate action changed meanwhile. Reload the page.",
    })
  return written
})

// The code's cum close, its last Day close before the ex-date, and the
// exchange's previous close on the ex-date, carried to the code's next trade
// when it didn't trade that day.
const closesAround = Effect.fnUntraced(function* (key: CorporateActionKey) {
  const closes = (yield* readCloses([key])).of(key)
  return {
    cumClose: Option.fromNullishOr(closes?.cumClose),
    previousClose: Option.fromNullishOr(closes?.previousClose),
  }
})

const HELD_ONLY = "Only a held corporate action takes a factor."

const apply = Effect.fnUntraced(function* (
  headers: Headers,
  key: CorporateActionKey,
  basis: FactorBasis
) {
  const admin = yield* authorize(headers, "admin.resolve-corporate-action")
  const row = yield* readAction(key)
  yield* requireTakes(row, "applied", HELD_ONLY)
  const { cumClose, previousClose } = yield* closesAround(key)
  const factor =
    basis === "terms"
      ? yield* termsFactor(row, cumClose)
      : yield* closeFactor(previousClose, cumClose)
  if (Option.isNone(factor))
    return yield* new Conflict({
      message:
        basis === "terms"
          ? "No Day close before the ex-date gives this rights issue a cum close."
          : "The Day close has no previous close on or after the ex-date, or no close before it.",
    })
  return yield* write(
    row,
    { to: "applied", factor: factor.value, basis },
    admin
  )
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
    yield* requireTakes(
      row,
      "dismissed",
      "Only a held or applied corporate action is dismissed."
    )
    return yield* write(row, { to: "dismissed" }, admin)
  }
)

// Back to applied with the factor it had when one was applied by a basis,
// else back to held.
export const restoreCorporateAction = Effect.fn("restoreCorporateAction")(
  function* (headers: Headers, key: CorporateActionKey) {
    const admin = yield* authorize(headers, "admin.resolve-corporate-action")
    const row = yield* readAction(key)
    yield* requireTakes(
      row,
      "restored",
      "Only a dismissed corporate action is restored."
    )
    return yield* write(row, { to: "restored" }, admin)
  }
)
