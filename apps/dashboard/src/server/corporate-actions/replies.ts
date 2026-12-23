// Stockbit's corporate-action replies as the dashboard keeps them (spec
// apinrdw/kumora#1113, "Corporate actions store"): every CorporateActionReply
// the relay sends, whole, in ArchiveDb's corporate_action_reply
// (archive-migrations/0015). Nothing changes or removes a kept reply, so a
// parser fix can read every one again.
// Decision: corporate actions come from Stockbit through the relay
// (packages/relay/docs/adr/0037-corporate-actions-come-from-stockbit-through-the-relay.md)
import { CorporateActionType, type IngestUp } from "@workspace/relay"
import { DateTime, Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import { decodeRows } from "../d1.ts"

type CorporateActionReply = Extract<
  IngestUp,
  { readonly _tag: "CorporateActionReply" }
>

// A reply is named by its list, year and when it was received, so the
// envelope a fresh socket's catch-up sends again is kept once.
const KEEP = `INSERT INTO corporate_action_reply (type, year, received_at, body)
SELECT ?1, ?2, ?3, ?4
WHERE NOT EXISTS (
  SELECT 1 FROM corporate_action_reply
  WHERE type = ?1 AND year IS ?2 AND received_at = ?3
)`

// The kept reply, by its id, whether this envelope or an earlier copy of it
// kept it.
export const keepReply = Effect.fnUntraced(function* (
  reply: CorporateActionReply
) {
  const receivedAt = DateTime.formatIso(reply.receivedAt)
  const params = [reply.type, reply.year ?? null, receivedAt]
  const [, rows = []] = yield* (yield* ArchiveDb).batch([
    { sql: KEEP, params: [...params, reply.body] },
    {
      sql: "SELECT id FROM corporate_action_reply WHERE type = ?1 AND year IS ?2 AND received_at = ?3",
      params,
    },
  ])
  const [kept] = yield* decodeRows(Schema.Struct({ id: Schema.Int }))(rows)
  return { id: kept!.id, type: reply.type, receivedAt, body: reply.body }
})

const KeptReply = Schema.Struct({
  id: Schema.Int,
  type: CorporateActionType,
  // Null for the list without a year.
  year: Schema.NullOr(Schema.Int),
  receivedAt: Schema.DateTimeUtcFromString,
  body: Schema.String,
})

// Every kept reply, oldest first: what a parse reads.
export const keptReplies = Effect.gen(function* () {
  const [rows = []] = yield* (yield* ArchiveDb).batch([
    {
      sql: `SELECT id, type, year, received_at AS receivedAt, body
FROM corporate_action_reply ORDER BY received_at, id`,
      params: [],
    },
  ])
  return yield* decodeRows(KeptReply)(rows)
})
