// The Corporate actions admin page (spec apinrdw/kumora#1113, "Admin page"):
// every corporate action, newest ex-date first, and what an admin may do to
// one. A held action takes the factor from Stockbit's terms or the
// close-derived one, or is dismissed; an applied one is dismissed; a
// dismissed one is restored. Each records its factor's basis and the admin.
// The Broker inventory read (../broker-totals/inventory.ts) applies the
// stored factor of an applied action at once.
import { Conflict, NotFound } from "@workspace/server"
import { Effect, Option, Schema } from "effect"

import type { FileRoutesByFullPath } from "@/routeTree.gen"
import { ArchiveDb } from "@/server/archive/archive-db"
import type { ArchiveState } from "@/server/archive/archive-status"
import { Auth } from "@/server/auth/auth"
import { decide, type Action } from "@/server/auth/policy"
import { refusal } from "@/server/auth/refusal"
import { accountOf } from "@/server/auth/session-account"
import {
  CorporateActionStatus,
  type CorporateActionFilter,
  type FactorBasis,
} from "@/server/corporate-actions/action"
import { readCloses } from "@/server/corporate-actions/closes"
import { closeFactor, termsFactor } from "@/server/corporate-actions/factor"
import {
  CorporateActionRow,
  ROW_COLUMNS,
  resolvableFrom,
  resolve,
  type Resolution,
} from "@/server/corporate-actions/store"

const PATH = "/admin/corporate-actions" satisfies keyof FileRoutesByFullPath

// An action as the page showed it to the admin who clicks: what every
// resolve is sent, and the server function's input.
export { CorporateActionRow }

const decodeRows = Schema.decodeUnknownEffect(Schema.Array(CorporateActionRow))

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

// The most corporate actions the page lists: the newest ex-dates of its
// filter. The table grows by some hundred a year, and a Worker holds no
// more of it than this.
export const MAX_LISTED = 500

const StatusCount = Schema.Struct({
  status: CorporateActionStatus,
  count: Schema.Int,
})
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(StatusCount))

// The page's state, how many actions are held, how many `filter` has, and
// the newest MAX_LISTED of them. What the corporate actions ask of an admin:
// a held one needs attention, one the parse still waits on waits.
export const corporateActionsPage = Effect.fn("corporateActionsPage")(
  function* (headers: Headers, filter: CorporateActionFilter = "all") {
    yield* authorize(headers, "admin.view-corporate-actions")
    const [counted, rows] = yield* (yield* ArchiveDb).batch([
      {
        sql: "SELECT status, count(*) AS count FROM corporate_action GROUP BY status",
        params: [],
      },
      {
        sql: `SELECT ${ROW_COLUMNS} FROM corporate_action WHERE ?1 = 'all' OR status = ?1 ORDER BY ex_date DESC, code, kind LIMIT ?2`,
        params: [filter, MAX_LISTED],
      },
    ])
    const counts = yield* decodeCounts(counted ?? []).pipe(Effect.orDie)
    const of = (status: CorporateActionStatus) =>
      counts.find((each) => each.status === status)?.count ?? 0
    const every = counts.reduce((sum, { count }) => sum + count, 0)
    const state: ArchiveState =
      every === 0
        ? "nothing-archived"
        : of("held") > 0
          ? "needs-attention"
          : of("waiting") > 0
            ? "waiting"
            : "current"
    return {
      state,
      held: of("held"),
      total: filter === "all" ? every : of(filter),
      actions: yield* decodeRows(rows ?? []).pipe(Effect.orDie),
    }
  }
)

// A Conflict naming the status the admin saw when `to` doesn't take it.
const requireTakes = Effect.fnUntraced(function* (
  seen: CorporateActionRow,
  to: Resolution["to"],
  what: string
) {
  if (!(yield* resolvableFrom(to)).includes(seen.status))
    return yield* new Conflict({
      message: `${what} This one is ${seen.status}.`,
    })
})

// Decision: a corporate action's row has one write rule
// (apps/dashboard/docs/adr/0193-a-corporate-action-s-row-has-one-write-rule.md)
//
// Writes `resolution` over the action while it is still the row the admin
// `seen`, and returns it as written. Whatever changed it since the page
// showed it, a reply's correction, a check or another admin, answers a
// Conflict, and a row that isn't there NotFound. Nothing is read first: the
// one statement decides.
const write = Effect.fnUntraced(function* (
  seen: CorporateActionRow,
  resolution: Resolution,
  admin: string
) {
  const [rows, there] = yield* (yield* ArchiveDb).batch([
    yield* resolve(seen, resolution, admin),
    {
      sql: "SELECT 1 FROM corporate_action WHERE code = ? AND kind = ? AND ex_date = ?",
      params: [seen.code, seen.kind, seen.exDate],
    },
  ])
  const [written] = yield* decodeRows(rows ?? []).pipe(Effect.orDie)
  if (written !== undefined) return written
  if (there?.length !== 1)
    return yield* new NotFound({ message: "No such corporate action." })
  return yield* new Conflict({
    message: "This corporate action changed meanwhile. Reload the page.",
  })
})

// The code's cum close, its last Day close before the ex-date, and the
// exchange's previous close on the ex-date, carried to the code's next trade
// when it didn't trade that day. None from across an unsealed trading day.
const closesAround = Effect.fnUntraced(function* (seen: CorporateActionRow) {
  const closes = (yield* readCloses([seen])).of(seen)
  return {
    cumClose: Option.fromNullishOr(closes?.cumClose),
    previousClose: Option.fromNullishOr(closes?.previousClose),
  }
})

const HELD_ONLY = "Only a held corporate action takes a factor."

// A factor for the held action the admin `seen`: from the terms the page
// showed, or from the Day close around its ex-date.
const apply = Effect.fnUntraced(function* (
  headers: Headers,
  seen: CorporateActionRow,
  basis: FactorBasis
) {
  const admin = yield* authorize(headers, "admin.resolve-corporate-action")
  yield* requireTakes(seen, "applied", HELD_ONLY)
  const { cumClose, previousClose } = yield* closesAround(seen)
  const factor =
    basis === "terms"
      ? yield* termsFactor(seen, cumClose)
      : yield* closeFactor(previousClose, cumClose)
  if (Option.isNone(factor))
    return yield* new Conflict({
      message:
        basis === "terms"
          ? "No Day close before the ex-date gives this rights issue a cum close."
          : "The Day close has no previous close on or after the ex-date, or no close before it.",
    })
  return yield* write(
    seen,
    { to: "applied", factor: factor.value, basis },
    admin
  )
})

export const applyTermsFactor = Effect.fn("applyTermsFactor")(function* (
  headers: Headers,
  seen: CorporateActionRow
) {
  return yield* apply(headers, seen, "terms")
})

export const applyCloseFactor = Effect.fn("applyCloseFactor")(function* (
  headers: Headers,
  seen: CorporateActionRow
) {
  return yield* apply(headers, seen, "close")
})

// A dismissed action keeps its factor and basis, so a restore applies them
// again.
export const dismissCorporateAction = Effect.fn("dismissCorporateAction")(
  function* (headers: Headers, seen: CorporateActionRow) {
    const admin = yield* authorize(headers, "admin.resolve-corporate-action")
    yield* requireTakes(
      seen,
      "dismissed",
      "Only a held or applied corporate action is dismissed."
    )
    return yield* write(seen, { to: "dismissed" }, admin)
  }
)

// Back to applied with the factor it had when one was applied by a basis,
// else back to held.
export const restoreCorporateAction = Effect.fn("restoreCorporateAction")(
  function* (headers: Headers, seen: CorporateActionRow) {
    const admin = yield* authorize(headers, "admin.resolve-corporate-action")
    yield* requireTakes(
      seen,
      "restored",
      "Only a dismissed corporate action is restored."
    )
    return yield* write(seen, { to: "restored" }, admin)
  }
)
