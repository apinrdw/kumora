// Seam 2 of spec apinrdw/kumora#1113, its parse (issue apinrdw/kumora#1116):
// a kept Stockbit reply becomes corporate actions, each checked against the
// Day close's previous close on its ex-date over its cum close, then
// read back adjusted through the Broker inventory read.
import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCode,
  IngestProtocolVersion,
  StockCode,
  WibDate,
  encodeIngestUp,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Deferred, Effect, Fiber, Layer, Logger, Scope } from "effect"
import { TestClock } from "effect/testing"

import { writeBuiltDay, type DayBuild } from "@/server/broker-totals/db"
import { brokerInventory } from "@/server/broker-totals/inventory"
import { ArchiveDb } from "@/server/archive/archive-db"
import { parseReply, type ReplyToParse } from "@/server/corporate-actions/parse"
import {
  makeTradingDay,
  type PeerState,
} from "@/server/market-live/trading-day"

import { everySplit } from "../../interleaved"
import { memoryArchiveDb } from "../archive/memory-archive-db"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db"
import { memoryDayCloseDb } from "../day-close/memory-day-close-db"
import {
  doubleField,
  messageField,
  stringField,
  varintField,
} from "../market-live/protobuf"
import { memorySql } from "../market-live/sql"
import recorded from "../market-live/fixtures/ajaib-trades-2026-11-09.json"
import bonus from "./fixtures/stockbit-bonus.json"
import reversesplit from "./fixtures/stockbit-reversesplit.json"
import rightissue from "./fixtures/stockbit-rightissue.json"
import stocksplit from "./fixtures/stockbit-stocksplit.json"

const TOKEN = "e2e-ingest-token"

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

type ReplyType = "stocksplit" | "reversesplit" | "rightissue" | "bonus"

// Stockbit's split or reverse split row, the fixture's shape with these terms.
const splitRow = (row: {
  readonly id: string
  readonly code: string
  readonly exDate: string
  readonly old: number
  readonly new: number
}) => ({
  ...stocksplit.data.stocksplit[0]!,
  stocksplit_id: row.id,
  company_symbol: row.code,
  stocksplit_exdate: row.exDate,
  stocksplit_old: String(row.old),
  stocksplit_new: String(row.new),
  // The formatted ratio is never read: a wrong one changes nothing.
  stocksplit_ratio: "9.999 : 1",
  stocksplit_factor: "123",
})

// Stockbit's bonus row, the fixture's SPMA with these fields changed.
const SPMA = bonus.data.bonus.find(
  ({ company_symbol }) => company_symbol === "SPMA"
)!
const bonusBody = (
  rows: ReadonlyArray<{ readonly [field in keyof typeof SPMA]?: unknown }>
) =>
  JSON.stringify({
    data: { bonus: rows.map((row) => ({ ...SPMA, ...row })) },
    message: "ok",
  })

// Stockbit's rights issue row, the fixture's shape with these terms.
const rightsRow = (row: {
  readonly id: string
  readonly code: string
  readonly exDate: string
  readonly old: number
  readonly new: number
  readonly price: number
}) => ({
  ...rightissue.data.rightissue[0]!,
  rightissue_id: row.id,
  company_symbol: row.code,
  rightissue_exdate: row.exDate,
  rightissue_old: String(row.old),
  rightissue_new: String(row.new),
  rightissue_price: row.price,
  rightissue_ratio: "15.200 : 11.517",
  rightissue_factor: "9",
})

const splitsBody = (rows: ReadonlyArray<ReturnType<typeof splitRow>>) =>
  JSON.stringify({ data: { stocksplit: rows }, message: "ok" })
const reversesBody = (rows: ReadonlyArray<ReturnType<typeof splitRow>>) =>
  JSON.stringify({ data: { stock_reverse: rows }, message: "ok" })
const rightsBody = (rows: ReadonlyArray<ReturnType<typeof rightsRow>>) =>
  JSON.stringify({ data: { rightissue: rows }, message: "ok" })

// Stockbit's `liveprice` frame of a stock on the regular board at 15:59 WIB
// on `date`.
const livePriceFrame = (
  date: string,
  price: { readonly code: string; readonly last: number; previous: number }
) =>
  Uint8Array.from(
    messageField(9, [
      ...stringField(1, price.code),
      ...doubleField(2, price.last),
      ...doubleField(3, 1_000_000),
      ...doubleField(7, 100),
      ...stringField(11, `${date}T15:59:00+07:00`),
      ...doubleField(13, price.previous),
      ...doubleField(14, 5e9),
      ...messageField(15, [
        ...doubleField(1, price.last - price.previous),
        ...doubleField(
          2,
          ((price.last - price.previous) / price.previous) * 100
        ),
      ]),
      ...varintField(23, 1),
    ])
  )

interface StoredAction {
  readonly code: string
  readonly kind: string
  readonly exDate: string
  readonly oldShares: number
  readonly newShares: number
  readonly exercisePrice: number | null
  readonly status: string
  readonly factor: number | null
  readonly source: string
  readonly resolvedBy: string | null
}

// The trading day of `date`, over one ArchiveDb and one Day close DB, with
// its relay signed in, at 08:40 WIB.
const tradingDay = Effect.fnUntraced(function* (date = "2026-12-23") {
  yield* TestClock.setTime(Date.parse(`${date}T08:40:00+07:00`))
  const archive = memoryArchiveDb()
  const closes = memoryDayCloseDb()
  const scope = yield* Scope.make()
  const day = yield* makeTradingDay({
    sql: memorySql(),
    date: WibDate.make(date),
    viewers: Effect.succeed([]),
    viewersOf: () => Effect.succeed([]),
    archiveDb: archive.layer,
    dayCloseDb: closes.layer,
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
  // Sends a reply received at `receivedAt` and returns the id it is kept by.
  // The reply of a past year's list names its year.
  const send = Effect.fnUntraced(function* (
    type: ReplyType,
    body: string,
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
        body,
      })
    )
    const row = archive.database
      .prepare(
        "SELECT id FROM corporate_action_reply WHERE received_at = ? AND type = ?"
      )
      .get(DateTime.formatIso(DateTime.makeUnsafe(receivedAt)), type) as {
      id: number
    }
    return String(row.id)
  })
  // A sealed day's Day close of `code`: its last price and the exchange's
  // previous close.
  const sealed = (
    on: string,
    code: string,
    last: number,
    previousClose?: number
  ) => {
    closes.database
      .prepare(
        "INSERT INTO day_close (day, code, last, previous_close, open, high, low, value, volume, frequency, regular_value) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1)"
      )
      .run(on, code, last, previousClose ?? null, last, last, last)
    closes.database
      .prepare("INSERT OR IGNORE INTO sealed_days (day) VALUES (?)")
      .run(on)
  }
  const actions = () =>
    archive.database
      .prepare(
        "SELECT code, kind, ex_date AS exDate, old_shares AS oldShares, new_shares AS newShares, exercise_price AS exercisePrice, status, factor, source, resolved_by AS resolvedBy FROM corporate_action ORDER BY ex_date, code, kind"
      )
      .all() as unknown as ReadonlyArray<StoredAction>
  const frames = Effect.fnUntraced(function* (list: ReadonlyArray<Uint8Array>) {
    yield* ingest(
      yield* encodeIngestUp({
        _tag: "Frames",
        protocolVersion: IngestProtocolVersion,
        feed: "Stockbit",
        connection: "A",
        receivedAt: yield* DateTime.now,
        frames: list,
      })
    )
  })
  // One Ajaib trade of `code` at 15:59 WIB: a day without one seals no Day
  // close.
  const trade = Effect.fnUntraced(function* (code: string, price: number) {
    yield* ingest(
      yield* encodeIngestUp({
        _tag: "Frames",
        protocolVersion: IngestProtocolVersion,
        feed: "Ajaib",
        stream: "trade",
        connection: "A",
        receivedAt: yield* DateTime.now,
        frames: [
          JSON.stringify({
            ...JSON.parse(recorded.session1[0]!),
            ticker: code,
            price,
            lot: 1,
            tradedAt: `${date}T15:59:00.000+07:00`,
            tradeNum: `${date.replaceAll("-", "")}0000000001`,
          }),
        ],
      })
    )
  })
  // 17:00 WIB, and the alarm that seals the day.
  const seal = Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse(`${date}T17:00:00+07:00`))
    yield* day.alarm.pipe(Effect.provide(env))
  })
  return { send, sealed, actions, frames, trade, seal, archive }
})

// Factors to 6 places, as a trader reads them.
const rounded = (actions: ReadonlyArray<StoredAction>) =>
  actions.map((action) => ({
    ...action,
    factor:
      action.factor === null ? null : Math.round(action.factor * 1e6) / 1e6,
  }))

// RMKE's 1:5 split, ex 2026-07-17: IDX's previous close was 2,480 ÷ 5.
const RMKE = {
  id: "5001",
  code: "RMKE",
  exDate: "2026-07-17",
  old: 1,
  new: 5,
} as const

// A rights issue shaped like VKTR's of 2026-10-07, whose TERP was 672.87 and
// whose previous close IDX set at 675, a tick of 5 above. Stockbit's own
// terms for it are not in the #1119 samples: these give the same TERP.
const VKTR = {
  id: "11500",
  code: "VKTR",
  exDate: "2026-10-07",
  old: 13,
  new: 2,
  price: 490,
} as const
const VKTR_TERP = (701 * 13 + 490 * 2) / 15

describe("parsing kept corporate-action replies", () => {
  it.effect(
    "the #1119 samples parse into their actions, each checked against its day closes, and parse again to the same",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // BMAS 655:104 at 350, ex 2026-11-24: cum close 428, TERP 417.31,
        // which IDX set as the previous close, 418.
        day.sealed("2026-11-23", "BMAS", 428, 430)
        day.sealed("2026-11-24", "BMAS", 420, 418)
        // BAJA 2:1 at 500 over a cum close of 334: out of the money, and
        // IDX kept the cum close.
        day.sealed("2026-09-25", "BAJA", 334, 330)
        day.sealed("2026-09-28", "BAJA", 340, 334)
        const splits = yield* day.send(
          "stocksplit",
          JSON.stringify(stocksplit),
          "2026-12-23T01:40:01.000Z"
        )
        const reverses = yield* day.send(
          "reversesplit",
          JSON.stringify(reversesplit),
          "2026-12-23T01:40:02.000Z"
        )
        const rights = yield* day.send(
          "rightissue",
          JSON.stringify(rightissue),
          "2026-12-23T01:40:03.000Z"
        )
        const expected = [
          // BBRM's 3:2 reverse split of 2022 is before any Day close: it
          // can't be checked, so it is held.
          {
            code: "BBRM",
            kind: "reverse_split",
            exDate: "2022-02-18",
            oldShares: 3,
            newShares: 2,
            exercisePrice: null,
            status: "held",
            factor: null,
            source: reverses,
            resolvedBy: null,
          },
          {
            code: "BAJA",
            kind: "rights_issue",
            exDate: "2026-09-28",
            oldShares: 2,
            newShares: 1,
            exercisePrice: 500,
            status: "applied",
            factor: 1,
            source: rights,
            resolvedBy: null,
          },
          {
            code: "BMAS",
            kind: "rights_issue",
            exDate: "2026-11-24",
            oldShares: 655,
            newShares: 104,
            exercisePrice: 350,
            status: "applied",
            factor:
              Math.round(((428 * 655 + 350 * 104) / 759 / 428) * 1e6) / 1e6,
            source: rights,
            resolvedBy: null,
          },
          // PKPK's 1:10 split, ex 2026-12-29, comes after the newest sealed
          // day: it waits.
          {
            code: "PKPK",
            kind: "split",
            exDate: "2026-12-29",
            oldShares: 1,
            newShares: 10,
            exercisePrice: null,
            status: "waiting",
            factor: null,
            source: splits,
            resolvedBy: null,
          },
        ]
        assert.deepStrictEqual(rounded(day.actions()), expected)
        // The relay's catch-up sends the same replies again.
        yield* day.send(
          "stocksplit",
          JSON.stringify(stocksplit),
          "2026-12-23T01:40:01.000Z"
        )
        yield* day.send(
          "rightissue",
          JSON.stringify(rightissue),
          "2026-12-23T01:40:03.000Z"
        )
        assert.deepStrictEqual(rounded(day.actions()), expected)
      })
  )

  it.effect(
    "the recorded bonus shares and stock dividends parse with their payout day, each applied over IDX's closes",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // Each one's cum close, and the previous close IDX set from it.
        const CLOSES: Record<string, readonly [number, number]> = {
          RISE: [9_700, 6_550],
          MEGA: [5_050, 2_530],
          MEJA: [118, 101],
          WINS: [530, 525],
          SPMA: [222, 171],
          PPGL: [468, 280],
        }
        for (const row of bonus.data.bonus) {
          const closes = CLOSES[row.company_symbol]
          if (closes === undefined) continue
          day.sealed(row.stocksplit_cumdate, row.company_symbol, closes[0])
          day.sealed(
            row.stocksplit_exdate,
            row.company_symbol,
            closes[1],
            closes[1]
          )
        }
        yield* day.send(
          "bonus",
          JSON.stringify(bonus),
          "2026-12-23T01:40:04.000Z"
        )
        const paidOn = day.archive.database
          .prepare(
            "SELECT code, kind, paid_on AS paidOn FROM corporate_action ORDER BY ex_date"
          )
          .all()
          .map((row) => [row.code, row.kind, row.paidOn])
        assert.deepStrictEqual(paidOn, [
          ["RISE", "bonus", "2026-02-09"],
          ["WGSH", "bonus", "2026-04-24"],
          ["MEGA", "bonus", "2026-04-30"],
          ["CNMA", "bonus", "2026-04-28"],
          ["MEJA", "bonus", "2026-05-08"],
          ["WINS", "bonus", "2026-06-18"],
          ["SPMA", "bonus", "2026-07-30"],
          ["PPGL", "bonus", "2026-11-25"],
          ["PSSI", "bonus", "2026-11-27"],
        ])
        assert.deepStrictEqual(
          rounded(day.actions())
            .filter(({ code }) => code in CLOSES)
            .map(({ code, status, factor }) => [code, status, factor]),
          [
            ["RISE", "applied", 0.675676],
            ["MEGA", "applied", 0.5],
            ["MEJA", "applied", 0.857143],
            ["WINS", "applied", 0.986111],
            ["SPMA", "applied", 0.769231],
            ["PPGL", "applied", 0.6],
          ]
        )
      })
  )

  it.effect(
    "two bonus rows of one ex-date are held as one, which an admin's resolution settles for good, and logged",
    () =>
      withWarnings((warnings) =>
        Effect.gen(function* () {
          const day = yield* tradingDay()
          day.sealed("2026-07-08", "SPMA", 222, 220)
          // From both: 222 × 100 ÷ (100 + 30 + 20).
          day.sealed("2026-07-09", "SPMA", 148, 148)
          const rows = [
            { sahambonus_id: "7735", stocksplit_new: "20" },
            { sahambonus_id: "7730" },
          ]
          const sent = yield* day.send(
            "bonus",
            bonusBody(rows),
            "2026-12-23T01:40:01.000Z"
          )
          const stored = () =>
            day
              .actions()
              .map(({ newShares, status, resolvedBy }) => [
                newShares,
                status,
                resolvedBy,
              ])
          assert.deepStrictEqual(stored(), [[30, "held", null]])
          assert.deepStrictEqual(warnings, [
            [
              "Two bonus rows on one ex-date",
              { id: Number(sent), place: "SPMA 2026-07-09" },
            ],
          ])
          day.archive.database.exec(
            "UPDATE corporate_action SET status = 'dismissed', resolved_by = 'admin@example.com'"
          )
          // The next day's list, in the other order.
          yield* day.send(
            "bonus",
            bonusBody([...rows].reverse()),
            "2026-12-24T01:40:01.000Z"
          )
          assert.deepStrictEqual(stored(), [
            [30, "dismissed", "admin@example.com"],
          ])
        })
      )
  )

  it.effect("a moved payout day replaces the row", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      yield* day.send("bonus", bonusBody([{}]), "2026-12-23T01:40:01.000Z")
      yield* day.send(
        "bonus",
        bonusBody([{ stocksplit_paymentdate: "2026-08-03" }]),
        "2026-12-24T01:40:01.000Z"
      )
      assert.deepStrictEqual(
        day.archive.database
          .prepare("SELECT paid_on AS paidOn FROM corporate_action")
          .all()
          .map(({ paidOn }) => paidOn),
        ["2026-08-03"]
      )
    })
  )

  it.effect(
    "a split whose previous close is its cum close over its ratio is applied; one IDX didn't price that way is held",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        day.sealed("2026-07-16", "AKRA", 1_000, 1_000)
        day.sealed("2026-07-17", "AKRA", 1_010, 1_000)
        yield* day.send(
          "stocksplit",
          splitsBody([
            splitRow(RMKE),
            splitRow({ ...RMKE, id: "5002", code: "AKRA" }),
          ]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ code, status, factor }) => ({
            code,
            status,
            factor,
          })),
          [
            { code: "AKRA", status: "held", factor: null },
            { code: "RMKE", status: "applied", factor: 0.2 },
          ]
        )
      })
  )

  it.effect(
    "the reply of a past year's list parses as the day's does, an action before the first Day close held for want of its closes",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2480, 2400)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        const reply = yield* day.send(
          "stocksplit",
          splitsBody([
            splitRow(RMKE),
            splitRow({ ...RMKE, id: "4001", exDate: "2025-11-03" }),
          ]),
          "2026-12-23T01:40:00.000Z",
          2025
        )
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ exDate, status, factor, source }) => ({
            exDate,
            status,
            factor,
            source,
          })),
          [
            {
              exDate: "2025-11-03",
              status: "held",
              factor: null,
              source: reply,
            },
            {
              exDate: "2026-07-17",
              status: "applied",
              factor: 0.2,
              source: reply,
            },
          ]
        )
      })
  )

  it.effect(
    "a reverse split's previous close is its cum close times old over new; one IDX didn't price that way is held",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // A 3:2 reverse split over a cum close of 100: 150.
        day.sealed("2026-06-01", "BBRM", 100, 100)
        day.sealed("2026-06-02", "BBRM", 152, 150)
        // The same terms, but IDX kept the cum close.
        day.sealed("2026-06-01", "AKRA", 100, 100)
        day.sealed("2026-06-02", "AKRA", 101, 100)
        yield* day.send(
          "reversesplit",
          reversesBody([
            splitRow({
              id: "1",
              code: "BBRM",
              exDate: "2026-06-02",
              old: 3,
              new: 2,
            }),
            splitRow({
              id: "2",
              code: "AKRA",
              exDate: "2026-06-02",
              old: 3,
              new: 2,
            }),
          ]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ code, kind, status, factor }) => ({
            code,
            kind,
            status,
            factor,
          })),
          [
            {
              code: "AKRA",
              kind: "reverse_split",
              status: "held",
              factor: null,
            },
            {
              code: "BBRM",
              kind: "reverse_split",
              status: "applied",
              factor: 1.5,
            },
          ]
        )
      })
  )

  it.effect(
    "a rights issue agrees when its TERP rounds to the previous close within a tick, and not beyond",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-10-06", "VKTR", 701, 700)
        day.sealed("2026-10-07", "VKTR", 680, 675)
        // The same terms, but the exchange's previous close is 680, more
        // than a tick of 5 from the TERP of 672.87.
        day.sealed("2026-10-06", "AKRA", 701, 700)
        day.sealed("2026-10-07", "AKRA", 690, 680)
        // And with the cum close as the previous close, as if nothing
        // happened.
        day.sealed("2026-10-06", "BBCA", 701, 700)
        day.sealed("2026-10-07", "BBCA", 705, 701)
        yield* day.send(
          "rightissue",
          rightsBody([
            rightsRow(VKTR),
            rightsRow({ ...VKTR, id: "11501", code: "AKRA" }),
            rightsRow({ ...VKTR, id: "11502", code: "BBCA" }),
          ]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ code, status, factor }) => ({
            code,
            status,
            factor,
          })),
          [
            { code: "AKRA", status: "held", factor: null },
            { code: "BBCA", status: "held", factor: null },
            {
              code: "VKTR",
              status: "applied",
              factor: Math.round((VKTR_TERP / 701) * 1e6) / 1e6,
            },
          ]
        )
      })
  )

  it.effect(
    "a rights issue with no cum close is held; one at or above its cum close applies a factor of 1",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // No close before the ex-date at all.
        day.sealed("2026-10-07", "VKTR", 680, 675)
        // Exercise price 490 is the cum close: nobody gains by it.
        day.sealed("2026-10-06", "BAJA", 490, 480)
        day.sealed("2026-10-07", "BAJA", 495, 490)
        yield* day.send(
          "rightissue",
          rightsBody([
            rightsRow(VKTR),
            rightsRow({ ...VKTR, id: "11501", code: "BAJA" }),
          ]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ code, status, factor }) => ({
            code,
            status,
            factor,
          })),
          [
            { code: "BAJA", status: "applied", factor: 1 },
            { code: "VKTR", status: "held", factor: null },
          ]
        )
      })
  )

  it.effect(
    "the previous close of a code that didn't trade on its ex-date is the one it carried to its next trade",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        // No RMKE trade on the ex-date, sealed with another code's.
        day.sealed("2026-07-17", "BBCA", 8_000, 8_000)
        day.sealed("2026-07-20", "RMKE", 500, 496)
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ status, factor }) => ({ status, factor })),
          [{ status: "applied", factor: 0.2 }]
        )
      })
  )

  it.effect(
    "a code that didn't trade on the sealed days just before its ex-date keeps its last close",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // A Tuesday, then two sealed days without an RMKE trade.
        day.sealed("2026-07-14", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-15", "BBCA", 8_000, 8_000)
        day.sealed("2026-07-16", "BBCA", 8_000, 8_000)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ status, factor }) => ({ status, factor })),
          [{ status: "applied", factor: 0.2 }]
        )
      })
  )

  it.effect(
    "an action whose ex-date isn't sealed waits, then is checked when that day seals",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-12-22", "RMKE", 2_480, 2_450)
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow({ ...RMKE, exDate: "2026-12-23" })]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ status, factor }) => ({ status, factor })),
          [{ status: "waiting", factor: null }]
        )
        yield* TestClock.setTime(Date.parse("2026-12-23T15:59:00+07:00"))
        yield* day.trade("RMKE", 500)
        yield* day.frames([
          livePriceFrame("2026-12-23", {
            code: "RMKE",
            last: 500,
            previous: 496,
          }),
        ])
        yield* day.seal
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ status, factor }) => ({
            status,
            factor,
          })),
          [{ status: "applied", factor: 0.2 }]
        )
      })
  )

  it.effect(
    "an admin's resolution survives a reply with the same terms, and a corrected reply replaces the row and its resolution",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        const first = yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T01:40:01.000Z"
        )
        day.archive.database.exec(
          "UPDATE corporate_action SET status = 'dismissed', resolved_by = 'admin@example.com'"
        )
        // The next day's list names it again, unchanged.
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-24T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ status, resolvedBy, source }) => ({
            status,
            resolvedBy,
            source,
          })),
          [
            {
              status: "dismissed",
              resolvedBy: "admin@example.com",
              source: first,
            },
          ]
        )
        // Stockbit corrects the ratio to 1:4: the check now disagrees.
        const corrected = yield* day.send(
          "stocksplit",
          splitsBody([splitRow({ ...RMKE, new: 4 })]),
          "2026-12-25T01:40:01.000Z"
        )
        const correctedRow = {
          code: "RMKE",
          kind: "split",
          exDate: "2026-07-17",
          oldShares: 1,
          newShares: 4,
          exercisePrice: null,
          status: "held",
          factor: null,
          source: corrected,
          resolvedBy: null,
        }
        assert.deepStrictEqual(day.actions(), [correctedRow])
        // The older replies sent again, oldest first, don't bring the old
        // terms back.
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T01:40:01.000Z"
        )
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-24T01:40:01.000Z"
        )
        assert.deepStrictEqual(day.actions(), [correctedRow])
      })
  )

  it.effect(
    "a delayed reply older than the newest one that listed an action's terms replaces neither them nor an admin's resolution",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        const first = yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T01:00:00.000Z"
        )
        // A later list names the same terms again.
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-23T03:00:00.000Z"
        )
        day.archive.database.exec(
          "UPDATE corporate_action SET status = 'dismissed', resolved_by = 'admin@example.com'"
        )
        const standing = day.actions()
        assert.deepStrictEqual(
          standing.map(({ newShares, status, resolvedBy, source }) => ({
            newShares,
            status,
            resolvedBy,
            source,
          })),
          [
            {
              newShares: 5,
              status: "dismissed",
              resolvedBy: "admin@example.com",
              source: first,
            },
          ]
        )
        // A reply received between the two arrives last, with other terms
        // and, for the same Stockbit id, another ex-date.
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow({ ...RMKE, new: 4 })]),
          "2026-12-23T02:00:00.000Z"
        )
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow({ ...RMKE, exDate: "2026-07-20" })]),
          "2026-12-23T02:30:00.000Z"
        )
        assert.deepStrictEqual(day.actions(), standing)
        // Nor do all four sent again, oldest first.
        for (const [row, receivedAt] of [
          [RMKE, "2026-12-23T01:00:00.000Z"],
          [{ ...RMKE, new: 4 }, "2026-12-23T02:00:00.000Z"],
          [{ ...RMKE, exDate: "2026-07-20" }, "2026-12-23T02:30:00.000Z"],
          [RMKE, "2026-12-23T03:00:00.000Z"],
        ] as const)
          yield* day.send("stocksplit", splitsBody([splitRow(row)]), receivedAt)
        assert.deepStrictEqual(day.actions(), standing)
      })
  )

  it.effect(
    "a corrected ex-date moves the action: the row at the old ex-date goes",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow({ ...RMKE, exDate: "2026-07-16" })]),
          "2026-12-23T01:40:01.000Z"
        )
        yield* day.send(
          "stocksplit",
          splitsBody([splitRow(RMKE)]),
          "2026-12-24T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          rounded(day.actions()).map(({ exDate, status, factor }) => ({
            exDate,
            status,
            factor,
          })),
          [{ exDate: "2026-07-17", status: "applied", factor: 0.2 }]
        )
      })
  )

  it.effect(
    "a row Stockbit's reply can't give terms for is skipped, and the reply's other rows still parse",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
        day.sealed("2026-07-17", "RMKE", 500, 496)
        yield* day.send(
          "stocksplit",
          splitsBody([
            { ...splitRow({ ...RMKE, code: "AKRA" }), stocksplit_old: "" },
            splitRow(RMKE),
          ]),
          "2026-12-23T01:40:01.000Z"
        )
        assert.deepStrictEqual(
          day.actions().map(({ code }) => code),
          ["RMKE"]
        )
      })
  )
})

// Every warning logged while `test` runs, whole.
const withWarnings = <A, E, R>(
  test: (warnings: ReadonlyArray<unknown>) => Effect.Effect<A, E, R>
) => {
  const warnings: Array<unknown> = []
  const capture = Logger.make(({ logLevel, message }) => {
    if (logLevel === "Warn") warnings.push(message)
  })
  return test(warnings).pipe(Effect.provide(Logger.layer([capture])))
}

describe("a corporate-action reply that can't be read", () => {
  const AT = "2026-12-23T01:40:01.000Z"
  const PKPK = stocksplit.data.stocksplit[0]!
  const BMAS = rightissue.data.rightissue[0]!

  // Each reply, with what its one warning says of it beside its id. The
  // warnings are compared whole, so none can carry the body.
  const UNREAD: ReadonlyArray<{
    readonly name: string
    readonly type: ReplyType
    readonly body: string
    readonly rows: number
    readonly unread: number
    readonly first: string
  }> = [
    {
      name: "the recorded split with its old shares as a number",
      type: "stocksplit",
      body: JSON.stringify({
        data: { stocksplit: [{ ...PKPK, stocksplit_old: 1 }] },
      }),
      rows: 1,
      unread: 1,
      first: 'Expected string\n  at ["stocksplit_old"]',
    },
    {
      name: "two of three rights issues, the first without a price yet",
      type: "rightissue",
      body: JSON.stringify({
        data: {
          rightissue: [
            BMAS,
            { ...BMAS, rightissue_price: 0 },
            { ...BMAS, company_symbol: 7 },
          ],
        },
      }),
      rows: 3,
      unread: 2,
      first: 'Expected a value greater than 0\n  at ["rightissue_price"]',
    },
    {
      name: "bonus shares with no payout day yet",
      type: "bonus",
      body: bonusBody([{ stocksplit_paymentdate: "" }]),
      rows: 1,
      unread: 1,
      first:
        'Expected a string matching the RegExp ^\\d{4}-\\d{2}-\\d{2}$\n  at ["stocksplit_paymentdate"]',
    },
    {
      name: "bonus shares paid out on their ex-date",
      type: "bonus",
      body: bonusBody([{ stocksplit_paymentdate: "2026-07-09" }]),
      rows: 1,
      unread: 1,
      first: "the payout day must come after the ex-date",
    },
    {
      name: "a page of HTML",
      type: "stocksplit",
      body: "<!doctype html><title>Sign in</title>",
      rows: 0,
      unread: 0,
      first: "No list at data.stocksplit",
    },
    {
      name: "a null list",
      type: "reversesplit",
      body: JSON.stringify({ data: { stock_reverse: null } }),
      rows: 0,
      unread: 0,
      first: "No list at data.stock_reverse",
    },
    {
      name: "a list under another key",
      type: "rightissue",
      body: JSON.stringify({ data: { rights: [BMAS] } }),
      rows: 0,
      unread: 0,
      first: "No list at data.rightissue",
    },
  ]
  for (const { name, type, body, ...counted } of UNREAD)
    it.effect(`${name} logs one warning`, () =>
      withWarnings((warnings) =>
        Effect.gen(function* () {
          const day = yield* tradingDay()
          const id = Number(yield* day.send(type, body, AT))
          assert.deepStrictEqual(warnings, [
            ["Corporate actions not read", { type, id, ...counted }],
          ])
        })
      )
    )

  for (const [name, type, body] of [
    ["an empty list", "stocksplit", splitsBody([])],
    ["a recorded split", "stocksplit", JSON.stringify(stocksplit)],
    ["a recorded reverse split", "reversesplit", JSON.stringify(reversesplit)],
    ["the recorded rights issues", "rightissue", JSON.stringify(rightissue)],
    ["the recorded bonus shares", "bonus", JSON.stringify(bonus)],
  ] as const)
    it.effect(`${name} logs none`, () =>
      withWarnings((warnings) =>
        Effect.gen(function* () {
          const day = yield* tradingDay()
          yield* day.send(type, body, AT)
          assert.deepStrictEqual(warnings, [])
        })
      )
    )
})

// One day of RMKE around `close`: YP buys `lots` from AK.
const session = (close: number, lots: number): DayBuild => ({
  totals: [
    {
      code: StockCode.make("RMKE"),
      broker: BrokerCode.make("AK"),
      investorType: "F",
      buyLots: 0,
      buyValue: 0,
      sellLots: lots,
      sellValue: lots * 100 * close,
      buyFreq: 0,
      sellFreq: 40,
    },
    {
      code: StockCode.make("RMKE"),
      broker: BrokerCode.make("YP"),
      investorType: "D",
      buyLots: lots,
      buyValue: lots * 100 * close,
      sellLots: 0,
      sellValue: 0,
      buyFreq: 25,
      sellFreq: 0,
    },
  ],
  candles: [
    {
      code: StockCode.make("RMKE"),
      open: close,
      high: close,
      low: close,
      close,
      volume: lots,
      value: lots * 100 * close,
      trades: 65,
    },
  ],
  missingTrades: 0,
})

describe("a parsed corporate action in the Broker inventory read", () => {
  it.effect("adjusts the days before its ex-date and marks it", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      day.sealed("2026-07-16", "RMKE", 2_480, 2_450)
      day.sealed("2026-07-17", "RMKE", 500, 496)
      yield* day.send(
        "stocksplit",
        splitsBody([splitRow(RMKE)]),
        "2026-12-23T01:40:01.000Z"
      )
      const totals = memoryBrokerTotalsDb()
      const read = yield* Effect.gen(function* () {
        yield* writeBuiltDay(
          WibDate.make("2026-07-16"),
          session(2_480, 400),
          1,
          DateTime.makeUnsafe("2026-07-31T10:00:00Z")
        )
        yield* writeBuiltDay(
          WibDate.make("2026-07-17"),
          session(500, 2_000),
          1,
          DateTime.makeUnsafe("2026-07-31T10:00:00Z")
        )
        return yield* brokerInventory(
          StockCode.make("RMKE"),
          {
            from: WibDate.make("2026-07-16"),
            to: WibDate.make("2026-07-17"),
          },
          WibDate.make("2026-12-23")
        )
      }).pipe(Effect.provide(Layer.merge(totals.layer, day.archive.layer)))
      assert.deepStrictEqual(
        read.candles.close.map((close) => Math.round(close * 1e6) / 1e6),
        [496, 500]
      )
      assert.deepStrictEqual(
        read.totals.buyLots.map((lots) => Math.round(lots * 1e6) / 1e6),
        [0, 2_000, 0, 2_000]
      )
      assert.deepStrictEqual(read.exDates, [
        {
          day: WibDate.make("2026-07-17"),
          kind: "split",
          oldShares: 1,
          newShares: 5,
          state: "adjusted",
        },
      ])
    })
  )
})

// A kept reply listing Stockbit's split `stockbitId` of RMKE, 1 to `shares`.
const listing = (
  id: number,
  receivedAt: string,
  exDate: string,
  shares = 5,
  stockbitId = "one"
) =>
  ({
    id,
    type: "stocksplit",
    receivedAt,
    body: splitsBody([
      splitRow({ id: stockbitId, code: "RMKE", exDate, old: 1, new: shares }),
    ]),
  }) satisfies ReplyToParse
// Two replies for the split `one`, the newer correcting its ex-date from
// 21 to 22 December.
const OLDER = listing(1, "2026-12-23T01:40:00.000Z", "2026-12-21")
const NEWER = listing(2, "2026-12-23T01:41:00.000Z", "2026-12-22")
const AT_NEWER = "2026-12-23T01:41:00.000Z"

const stores = () => {
  const archive = memoryArchiveDb()
  const layer = Layer.merge(archive.layer, memoryDayCloseDb().layer)
  // Every column but `source`: the first reply parsed that gave the row's
  // terms, which is the order the replies arrived in, not their own.
  const rows = () =>
    archive.database
      .prepare("SELECT * FROM corporate_action ORDER BY ex_date")
      .all()
      .map(({ source: _, ...row }) => row)
  return { archive, layer, rows }
}

describe("two replies for one Stockbit action, parsed at once", () => {
  // The review's interleaving: the older reply's parse has read all it
  // reads of the table, the newer reply's runs whole, then the older writes.
  it.effect(
    "an older reply whose write lands after a newer one moved the action leaves the one row the newer wrote",
    () =>
      Effect.gen(function* () {
        const { archive, layer, rows } = stores()
        const reached = yield* Deferred.make<void>()
        const resume = yield* Deferred.make<void>()
        // Stops at the first batch that writes, until `resume`.
        const paused = Layer.effect(
          ArchiveDb,
          Effect.gen(function* () {
            const inner = yield* ArchiveDb
            return ArchiveDb.of({
              batch: (statements) =>
                statements.some(({ sql }) => !sql.startsWith("SELECT"))
                  ? Deferred.succeed(reached, undefined).pipe(
                      Effect.andThen(Deferred.await(resume)),
                      Effect.andThen(inner.batch(statements))
                    )
                  : inner.batch(statements),
            })
          })
        ).pipe(Layer.provide(archive.layer))
        const older = yield* Effect.forkChild(
          parseReply(OLDER).pipe(Effect.provide(paused), Effect.provide(layer))
        )
        yield* Deferred.await(reached)
        yield* parseReply(NEWER).pipe(Effect.provide(layer))
        yield* Deferred.succeed(resume, undefined)
        yield* Fiber.join(older)
        assert.deepStrictEqual(
          rows().map((row) => [row["ex_date"], row["confirmed_id"]]),
          [["2026-12-22", 2]]
        )
      })
  )

  // What the newer reply does to the action the older one listed, over a
  // row an earlier reply may have left.
  const RACES: ReadonlyArray<{
    readonly name: string
    readonly before?: ReplyToParse
    readonly newer: ReplyToParse
  }> = [
    { name: "corrects its ex-date", newer: NEWER },
    {
      name: "corrects its ex-date back to where an earlier reply had it",
      before: listing(0, "2026-12-23T01:39:00.000Z", "2026-12-22"),
      newer: NEWER,
    },
    {
      name: "corrects its terms",
      newer: listing(2, AT_NEWER, "2026-12-21", 4),
    },
    { name: "lists it again", newer: listing(2, AT_NEWER, "2026-12-21") },
    {
      name: "lists another action on its ex-date",
      newer: listing(2, AT_NEWER, "2026-12-21", 4, "two"),
    },
    {
      name: "moves another action onto its ex-date",
      before: listing(0, "2026-12-23T01:39:00.000Z", "2026-12-18", 4, "two"),
      newer: listing(2, AT_NEWER, "2026-12-21", 4, "two"),
    },
  ]

  // Calibration: the rows the first race must end with, so a check that
  // compared two wrong tables alike would not pass.
  it.effect("parsed oldest first, a corrected ex-date leaves one row", () =>
    Effect.gen(function* () {
      const { layer, rows } = stores()
      yield* parseReply(OLDER).pipe(Effect.provide(layer))
      yield* parseReply(NEWER).pipe(Effect.provide(layer))
      assert.deepStrictEqual(
        rows().map((row) => [row["ex_date"], row["confirmed_id"]]),
        [["2026-12-22", 2]]
      )
    })
  )

  // Every point either parse can be suspended at, the other running whole
  // meanwhile, ends as parsing the replies oldest first does.
  for (const { name, before, newer } of RACES)
    for (const [suspended, first, second] of [
      ["older", OLDER, newer],
      ["newer", newer, OLDER],
    ] as const)
      it.effect(
        `a newer reply that ${name}: wherever the ${suspended} reply's parse is suspended while the other's runs, the rows are those of parsing oldest first`,
        () =>
          Effect.gen(function* () {
            const setup = Effect.gen(function* () {
              const made = stores()
              if (before !== undefined)
                yield* parseReply(before).pipe(Effect.provide(made.layer))
              return made
            })
            const inOrder = yield* setup
            yield* parseReply(OLDER).pipe(Effect.provide(inOrder.layer))
            yield* parseReply(newer).pipe(Effect.provide(inOrder.layer))
            const operations = yield* everySplit({
              setup,
              first: ({ layer }) =>
                parseReply(first).pipe(Effect.provide(layer)),
              second: ({ layer }) =>
                parseReply(second).pipe(Effect.provide(layer)),
              check: ({ rows }, at) =>
                Effect.sync(() =>
                  assert.deepStrictEqual(
                    rows(),
                    inOrder.rows(),
                    `split at ${at}`
                  )
                ),
              holdFirst: true,
            })
            assert.isAbove(operations, 0)
          })
      )
})
