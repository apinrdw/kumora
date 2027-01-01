// Seam 2 of spec apinrdw/kumora#1113, its ingest part: the relay's
// CorporateActionReply envelopes go in through a trading day's ingest
// socket, and every reply is kept whole in ArchiveDb with when it was
// received.
import { assert, describe, it } from "@effect/vitest"
import {
  IngestProtocolVersion,
  WibDate,
  encodeIngestUp,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Layer, Scope } from "effect"
import { TestClock } from "effect/testing"

import {
  makeTradingDay,
  type PeerState,
} from "@/server/market-live/trading-day"

import { memoryArchiveDb } from "../archive/memory-archive-db"
import { memorySql } from "../market-live/sql"
import bonus from "./fixtures/stockbit-bonus.json"
import reversesplit from "./fixtures/stockbit-reversesplit.json"
import rightissue from "./fixtures/stockbit-rightissue.json"
import stocksplit from "./fixtures/stockbit-stocksplit.json"

const TOKEN = "e2e-ingest-token"
const DAY = WibDate.make("2026-12-23")

const env = Layer.succeed(WorkerEnv)(
  // Only the binding the object reads.
  { INGEST_TOKEN: TOKEN } as unknown as WorkerEnv["Service"]
)

const relaySocket = () => {
  let state: PeerState = "new"
  return {
    send: () => Effect.void,
    close: () => Effect.void,
    open: Effect.succeed(true),
    state: Effect.sync(() => state),
    setState: (next: PeerState) =>
      Effect.sync(() => {
        state = next
      }),
  }
}

const FIXTURES = {
  stocksplit: JSON.stringify(stocksplit),
  reversesplit: JSON.stringify(reversesplit),
  rightissue: JSON.stringify(rightissue),
  bonus: JSON.stringify(bonus),
} as const
type ReplyType = keyof typeof FIXTURES

// A trading day of DAY over one ArchiveDb, with its relay signed in.
const tradingDay = Effect.fnUntraced(function* () {
  const archive = memoryArchiveDb()
  const scope = yield* Scope.make()
  const day = yield* makeTradingDay({
    sql: memorySql(),
    date: DAY,
    viewers: Effect.succeed([]),
    viewersOf: () => Effect.succeed([]),
    archiveDb: archive.layer,
  }).pipe(Scope.provide(scope))
  const socket = relaySocket()
  const ingest = (text: string) =>
    day.ingestMessage(socket, text).pipe(Effect.provide(env))
  yield* ingest(
    yield* encodeIngestUp({
      _tag: "Token",
      protocolVersion: IngestProtocolVersion,
      token: TOKEN,
    })
  )
  const send = Effect.fnUntraced(function* (
    type: ReplyType,
    receivedAt: string,
    year?: number
  ) {
    yield* ingest(
      yield* encodeIngestUp({
        _tag: "CorporateActionReply",
        protocolVersion: IngestProtocolVersion,
        receivedAt: DateTime.makeUnsafe(receivedAt),
        type,
        ...(year === undefined ? {} : { year }),
        body: FIXTURES[type],
      })
    )
  })
  // Every kept reply, oldest first.
  const kept = Effect.sync(() =>
    (
      archive.database
        .prepare(
          "SELECT id, type, year, received_at AS receivedAt, body FROM corporate_action_reply ORDER BY received_at, id"
        )
        .all() as unknown as ReadonlyArray<{
        id: number
        type: ReplyType
        year: number | null
        receivedAt: string
        body: string
      }>
    ).map((reply) => ({
      ...reply,
      receivedAt: DateTime.makeUnsafe(reply.receivedAt),
    }))
  )
  // 17:00 WIB, and the alarm that seals the day.
  const seal = Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-12-23T10:00:00Z"))
    yield* day.alarm.pipe(Effect.provide(env))
  })
  return { send, kept, seal, archive }
})

// 08:40 WIB on DAY.
const atOpen = TestClock.setTime(Date.parse("2026-12-23T01:40:00Z"))

describe("Stockbit's corporate-action replies", () => {
  it.effect(
    "each reply is kept whole with its list, year and when it was received",
    () =>
      Effect.gen(function* () {
        yield* atOpen
        const { send, kept } = yield* tradingDay()
        yield* send("stocksplit", "2026-12-23T01:40:01.000Z")
        yield* send("reversesplit", "2026-12-23T01:40:02.000Z")
        yield* send("rightissue", "2026-12-23T01:40:03.000Z", 2026)
        const replies = yield* kept
        assert.deepStrictEqual(
          replies.map(({ id: _, ...reply }) => reply),
          [
            {
              type: "stocksplit",
              year: null,
              receivedAt: DateTime.makeUnsafe("2026-12-23T01:40:01.000Z"),
              body: FIXTURES.stocksplit,
            },
            {
              type: "reversesplit",
              year: null,
              receivedAt: DateTime.makeUnsafe("2026-12-23T01:40:02.000Z"),
              body: FIXTURES.reversesplit,
            },
            {
              type: "rightissue",
              year: 2026,
              receivedAt: DateTime.makeUnsafe("2026-12-23T01:40:03.000Z"),
              body: FIXTURES.rightissue,
            },
          ]
        )
        // The body is the reply byte for byte: BMAS's exercise price reads
        // back from it.
        const rights = JSON.parse(replies[2]!.body) as typeof rightissue
        assert.strictEqual(rights.data.rightissue[0]?.rightissue_price, 350)
      })
  )

  it.effect(
    "a later reply of the same list is kept beside the earlier, never over it",
    () =>
      Effect.gen(function* () {
        yield* atOpen
        const { send, kept } = yield* tradingDay()
        yield* send("stocksplit", "2026-12-23T01:40:01.000Z")
        yield* send("stocksplit", "2026-12-24T01:40:01.000Z")
        const replies = yield* kept
        assert.deepStrictEqual(
          replies.map(({ receivedAt }) => DateTime.formatIso(receivedAt)),
          ["2026-12-23T01:40:01.000Z", "2026-12-24T01:40:01.000Z"]
        )
        assert.notStrictEqual(replies[0]!.id, replies[1]!.id)
      })
  )

  it.effect(
    "the same envelope sent again, as a fresh socket's catch-up does, is kept once",
    () =>
      Effect.gen(function* () {
        yield* atOpen
        const { send, kept } = yield* tradingDay()
        yield* send("rightissue", "2026-12-23T01:40:03.000Z")
        yield* send("rightissue", "2026-12-23T01:40:03.000Z")
        yield* send("rightissue", "2026-12-23T01:40:03.000Z", 2026)
        yield* send("rightissue", "2026-12-23T01:40:03.000Z", 2026)
        assert.lengthOf(yield* kept, 2)
      })
  )

  it.effect("a sealed day still keeps a reply", () =>
    Effect.gen(function* () {
      yield* atOpen
      const { send, kept, seal } = yield* tradingDay()
      yield* seal
      yield* send("stocksplit", "2026-12-23T10:05:00.000Z")
      assert.lengthOf(yield* kept, 1)
    })
  )

  it.effect("a kept reply can be neither changed nor removed", () =>
    Effect.gen(function* () {
      yield* atOpen
      const { send, archive } = yield* tradingDay()
      yield* send("stocksplit", "2026-12-23T01:40:01.000Z")
      assert.throws(() =>
        archive.database.exec("UPDATE corporate_action_reply SET body = '{}'")
      )
      assert.throws(() =>
        archive.database.exec("DELETE FROM corporate_action_reply")
      )
    })
  )
})
