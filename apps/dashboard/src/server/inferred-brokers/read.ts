// What a page shows of the stored inferred brokers: a filed side's broker, or
// why none is named, from the answers that are still current.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import { BrokerCode, type StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { reportKey } from "@/domain/ownership-changes"

import type { readBuiltDays } from "../broker-totals/db.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
import { HoldingsDb } from "../holdings/db.ts"
import { INFERRED_BROKER_VERSION } from "./version.ts"

const Match = Schema.Struct({
  disclosure: DisclosureKey,
  holderNumber: Schema.Number,
  side: Schema.Literals(["buy", "sell"]),
  day: Schema.String,
  outcome: Schema.Literals(["named", "several", "none"]),
  broker: Schema.NullOr(BrokerCode),
  matchedDay: Schema.NullOr(WibDate),
  builtAt: Schema.String,
  earlierDay: Schema.NullOr(WibDate),
  earlierBuiltAt: Schema.NullOr(Schema.String),
})

// Why no broker is named: the evidence points to several (they fit the trades,
// or could but for missing ones, or KSEI's record names others than the one
// that fits); none fits; the filed day has no broker data; or it has, and no
// current answer yet.
export const UnnamedReason = Schema.Literals([
  "several",
  "none",
  "no-data",
  "not-matched",
])
export type UnnamedReason = typeof UnnamedReason.Type

export const InferredBroker = Schema.TaggedUnion({
  // The broker the running trades of `matchedDay` point to: the filed day, or
  // the one two trading days earlier.
  Inferred: { broker: BrokerCode, matchedDay: WibDate },
  Unnamed: { reason: UnnamedReason },
})
export type InferredBroker = typeof InferredBroker.Type

// The answers for the ownership changes of `page`, a table of
// `disclosure_key`s, given for each change's current read and the rule's
// current version. currentAnswers checks the builds, in another database.
export const matchesIn = (page: string) =>
  Effect.succeed(
    `SELECT m.disclosure_key AS disclosure, m.holder_number AS holderNumber,
      m.kind AS side, m.day, m.outcome, m.broker, m.matched_day AS matchedDay,
      m.built_at AS builtAt, m.earlier_day AS earlierDay,
      m.earlier_built_at AS earlierBuiltAt
      FROM ${page} JOIN ownership_change c USING (disclosure_key)
      JOIN inferred_broker_match m ON m.disclosure_key = c.disclosure_key
        AND m.parsed_at = c.parsed_at
        AND m.rule_version = ${INFERRED_BROKER_VERSION}`
  )

// The most named matches read at once: 15 times those of the stock with the
// most holder-days filed (CYBR's 332 since October 2025, on 26 Dec 2026).
//
// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
const NAMED_MATCHES = 5_000

const Place = Schema.Struct({
  disclosure: Schema.String,
  holderNumber: Schema.Number,
  side: Schema.String,
  day: Schema.String,
})
type Place = typeof Place.Type

// `code`'s named answers past `after`, as matchesIn gives them, in key order,
// and where the next ones start: undefined after the last.
export const namedMatches = Effect.fnUntraced(function* (
  code: StockCode,
  after: Place | undefined
) {
  const [rows = []] = yield* (yield* HoldingsDb).batch([
    {
      sql: `WITH stock AS (
        SELECT disclosure_key FROM ownership_change WHERE stock_code = ?
      ) ${yield* matchesIn("stock")}
      WHERE m.outcome = 'named'
        AND (m.disclosure_key, m.holder_number, m.kind, m.day) > (?, ?, ?, ?)
      ORDER BY m.disclosure_key, m.holder_number, m.kind, m.day
      LIMIT ${NAMED_MATCHES}`,
      params: [
        code,
        after?.disclosure ?? "",
        after?.holderNumber ?? 0,
        after?.side ?? "",
        after?.day ?? "",
      ],
    },
  ])
  const last = yield* decodeRows(Place)(rows.slice(NAMED_MATCHES - 1))
  return { rows, after: last[0] }
})

type BuiltDays = Effect.Success<typeof readBuiltDays>

// The answers in `rows` of matchesIn that are current, given `built`, every
// built day: one from another build of either of its days isn't. Each with its
// report's key, and the side and day it was filed for.
export const currentAnswers = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>,
  built: BuiltDays
) {
  const builtAt = new Map<string, string>(
    built.map((each) => [each.day, each.builtAt])
  )
  const answers: Array<{
    readonly report: string
    readonly side: "buy" | "sell"
    readonly day: string
    readonly broker: InferredBroker
  }> = []
  for (const match of yield* decodeRows(Match)(rows)) {
    const { outcome, broker, matchedDay, earlierDay } = match
    if (
      match.builtAt !== builtAt.get(match.day) ||
      (earlierDay !== null &&
        match.earlierBuiltAt !== (builtAt.get(earlierDay) ?? null))
    )
      continue
    const filed = {
      report: yield* reportKey(match.disclosure, match.holderNumber),
      side: match.side,
      day: match.day,
    }
    if (outcome !== "named")
      answers.push({ ...filed, broker: { _tag: "Unnamed", reason: outcome } })
    else if (broker !== null && matchedDay !== null)
      answers.push({
        ...filed,
        broker: { _tag: "Inferred", broker, matchedDay },
      })
  }
  return answers
})

// Looks up the inferred broker of a holder's buys, or its sells, of a day as
// filed, or why there is none, among the current answers in `rows`.
export const inferredBrokers = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>,
  built: BuiltDays
) {
  const builtDays = new Set<string>(built.map(({ day }) => day))
  const answers = new Map(
    (yield* currentAnswers(rows, built)).map(
      ({ report, side, day, broker }) =>
        [`${report} ${side} ${day}`, broker] as const
    )
  )
  return (report: string, side: "buy" | "sell", day: string) =>
    Effect.succeed<InferredBroker>(
      answers.get(`${report} ${side} ${day}`) ?? {
        _tag: "Unnamed",
        reason: builtDays.has(day) ? "not-matched" : "no-data",
      }
    )
})
