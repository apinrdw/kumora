// What a page shows of the stored inferred brokers: a filed side's broker, or
// why none is named, from the answers that are still current.
//
// Decision: a broker is inferred only when one alone fits the filing
// (apps/dashboard/docs/adr/0200-a-broker-is-inferred-only-when-one-alone-fits-the-filing.md)
import { BrokerCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import { reportKey } from "@/domain/ownership-changes"

import type { readBuiltDays } from "../broker-totals/db.ts"
import { decodeRows } from "../d1.ts"
import { DisclosureKey } from "../disclosures/key.ts"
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

// Why no broker is inferred: several fit the filing; none does; the filed day
// has no broker data; or it has, and no current answer yet.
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
// current version. inferredBrokers checks the builds, in another database.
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

// Looks up the inferred broker of a holder's buys, or its sells, of a day as
// filed, or why there is none, among `rows` of matchesIn, given `built`, every
// built day. An answer from another build of either of its days is none.
export const inferredBrokers = Effect.fnUntraced(function* (
  rows: ReadonlyArray<Record<string, unknown>>,
  built: Effect.Success<typeof readBuiltDays>
) {
  const builtAt = new Map<string, string>(
    built.map((each) => [each.day, each.builtAt])
  )
  const answers = new Map<string, InferredBroker>()
  for (const match of yield* decodeRows(Match)(rows)) {
    const { outcome, broker, matchedDay, earlierDay } = match
    if (
      match.builtAt !== builtAt.get(match.day) ||
      (earlierDay !== null &&
        match.earlierBuiltAt !== (builtAt.get(earlierDay) ?? null))
    )
      continue
    const report = yield* reportKey(match.disclosure, match.holderNumber)
    const key = `${report} ${match.side} ${match.day}`
    if (outcome !== "named")
      answers.set(key, { _tag: "Unnamed", reason: outcome })
    else if (broker !== null && matchedDay !== null)
      answers.set(key, { _tag: "Inferred", broker, matchedDay })
  }
  return (report: string, side: "buy" | "sell", day: string) =>
    Effect.succeed<InferredBroker>(
      answers.get(`${report} ${side} ${day}`) ?? {
        _tag: "Unnamed",
        reason: builtAt.has(day) ? "not-matched" : "no-data",
      }
    )
})
