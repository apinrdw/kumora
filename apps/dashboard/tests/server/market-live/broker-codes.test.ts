// Spec apinrdw/kumora#244, "Dashboard: TradingDay's broker codes store": the
// trading day's broker codes over `memorySql`. Batches go in as the Worker
// hands them over, and the test reads the status the day answers, the codes
// it keeps, and that its recorded day stays as it was.
import { assert, describe, it } from "@effect/vitest"
import {
  BrokerCode,
  BrokerCodesProtocolVersion,
  IngestProtocolVersion,
  StockCode,
  OrderNumber,
  TradeNumber,
  WibDate,
  decodeBrokerCodesStatus,
  decodeRecordedBookEvents,
  decodeRecordedBrokerCodes,
  decodeRecordedCandles,
  decodeRecordedTape,
  encodeBrokerCodesBatch,
  encodeIngestUp,
  type BrokerCodesBatch,
  type Feed,
  type OrderNumbers,
  type RecordedDay,
  type RecordedResource,
  type TradeCodes,
  type TradeFields,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Layer, Option, Scope } from "effect"
import { TestClock } from "effect/testing"

import type { Sql } from "@/server/market-live/day-store"
import {
  TRADE_CODES_FACT,
  emptyRecords,
  putRecord,
} from "@/server/market-live/tape-chunks"
import {
  makeTradingDay,
  type Peer,
  type PeerState,
} from "@/server/market-live/trading-day"

import recorded from "./fixtures/ajaib-trades-2026-11-09.json"
import { counted, memorySql } from "./sql"

const TOKEN = "e2e-ingest-token"
const DAY = WibDate.make("2026-11-09")

const wib = (time: string, date = DAY) =>
  DateTime.makeUnsafe(`${date}T${time}+07:00`)

class FakeSocket implements Peer {
  open = Effect.succeed(true)
  private current: PeerState = "new"
  send = () => Effect.void
  close = () => Effect.void
  state = Effect.sync(() => this.current)
  setState = (state: PeerState) =>
    Effect.sync(() => {
      this.current = state
    })
}

const env = Layer.succeed(WorkerEnv)({
  INGEST_TOKEN: TOKEN,
} as unknown as WorkerEnv["Service"])

const codes = (
  buyer: string,
  seller: string,
  buyerType: "D" | "F" = "D",
  sellerType: "D" | "F" = "D"
): TradeCodes => ({
  buyer: BrokerCode.make(buyer),
  buyerType,
  seller: BrokerCode.make(seller),
  sellerType,
})

const FIELDS: TradeFields = {
  time: wib("15:00:00"),
  code: StockCode.make("BBCA"),
  price: 8_000,
  lots: 1,
  board: "RG",
  side: "buy",
}

const YP_CC = codes("YP", "CC", "D", "F")
const PD_KZ = codes("PD", "KZ", "F", "D")

const numbers = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at)

const tradingDay = Effect.fnUntraced(function* (
  options: {
    readonly sql?: Sql
    readonly date?: WibDate
  } = {}
) {
  const date = options.date ?? DAY
  const sql = options.sql ?? memorySql()
  const alarms: Array<DateTime.Utc> = []
  const indexed: Array<RecordedDay> = []
  const relays: Array<FakeSocket> = []
  const day = yield* makeTradingDay({
    sql,
    date,
    viewers: Effect.succeed([]),
    viewersOf: () => Effect.succeed([]),
    ingests: Effect.sync(() => relays),
    setAlarm: (at) => Effect.sync(() => void alarms.push(at)),
    recordDay: (row) => Effect.sync(() => void indexed.push(row)),
  }).pipe(Scope.provide(yield* Scope.make()))

  const post = Effect.fnUntraced(function* (
    feed: Feed,
    // A row's fields are FIELDS unless it names its own, or null for none,
    // and it carries order numbers when it names them.
    rows: ReadonlyArray<
      | readonly [number, TradeCodes]
      | readonly [number, TradeCodes, TradeFields | null]
      | readonly [number, TradeCodes, TradeFields | null, OrderNumbers]
    >,
    end?: number
  ) {
    const batch: BrokerCodesBatch = {
      version: BrokerCodesProtocolVersion,
      feed,
      day: date,
      rows: rows.map(([number, each, fields = FIELDS, orders]) =>
        orders !== undefined
          ? [TradeNumber.make(String(number)), each, fields, orders]
          : fields === null
            ? [TradeNumber.make(String(number)), each]
            : [TradeNumber.make(String(number)), each, fields]
      ),
      ...(end === undefined
        ? {}
        : { end: { n: TradeNumber.make(String(end)) } }),
    }
    const response = yield* day.brokerCodes.post(
      yield* encodeBrokerCodesBatch(batch)
    )
    assert.strictEqual(response.status, 200)
  })
  // The status GET's answer, with the GET's query.
  const statusAnswer = Effect.fnUntraced(function* (search = "") {
    const response = yield* day.brokerCodes
      .status(new URLSearchParams(search))
      .pipe(Effect.provide(env))
    assert.strictEqual(response.headers.get("Cache-Control"), "no-store")
    return {
      code: response.status,
      text: yield* Effect.promise(() => response.text()),
    }
  })
  const statusTextAfter = Effect.fnUntraced(function* (search = "") {
    const answer = yield* statusAnswer(search)
    assert.strictEqual(answer.code, 200)
    return answer.text
  })
  const statusText = statusTextAfter()
  const status = Effect.flatMap(statusText, decodeBrokerCodesStatus)
  const held = (number: number) =>
    day.brokerCodes.held(TradeNumber.make(String(number)))
  const orderNumbers = Effect.map(status, (each) => each.orderNumbers)
  const heldOrders = (number: number) =>
    day.brokerCodes.heldOrders(TradeNumber.make(String(number)))
  // The held order numbers GET's answer, with the GET's query.
  const orderNumbersAnswer = Effect.fnUntraced(function* (search = "") {
    const response = yield* day.brokerCodes.orderNumbers(
      new URLSearchParams(search)
    )
    assert.strictEqual(
      response.headers.get("Cache-Control"),
      "private, no-store"
    )
    return {
      code: response.status,
      body: yield* Effect.promise(() => response.json()),
    }
  })
  const missing = Effect.map(status, (each) =>
    each.missing.map(([from, to]) => [Number(from), Number(to)])
  )

  // The relay's ingest socket, its token sent.
  const relay = Effect.gen(function* () {
    const socket = new FakeSocket()
    relays.push(socket)
    yield* day
      .ingestMessage(
        socket,
        yield* encodeIngestUp({
          _tag: "Token",
          protocolVersion: IngestProtocolVersion,
          token: TOKEN,
        })
      )
      .pipe(Effect.provide(env))
    return socket
  })
  const ajaibTrades = Effect.fnUntraced(function* (
    socket: FakeSocket,
    seqs: ReadonlyArray<number>,
    time: string
  ) {
    yield* day
      .ingestMessage(
        socket,
        yield* encodeIngestUp({
          _tag: "Frames",
          protocolVersion: IngestProtocolVersion,
          feed: "Ajaib",
          stream: "trade",
          connection: "A",
          receivedAt: yield* DateTime.now,
          frames: seqs.map((seq) =>
            JSON.stringify({
              ...JSON.parse(recorded.session1[0]!),
              ticker: "BBCA",
              price: 8_000,
              lot: 1,
              tradedAt: `${DAY}T${time}.000+07:00`,
              tradeNum: `${DAY.replaceAll("-", "")}${String(seq).padStart(10, "0")}`,
            })
          ),
        })
      )
      .pipe(Effect.provide(env))
  })
  const alarm = day.alarm.pipe(Effect.provide(env))
  return {
    sql,
    day,
    post,
    status,
    statusText,
    statusTextAfter,
    statusAnswer,
    held,
    orderNumbers,
    heldOrders,
    orderNumbersAnswer,
    missing,
    alarms,
    indexed,
    relay,
    ajaibTrades,
    alarm,
  }
})

describe("a day's broker codes", () => {
  it.effect(
    "before any end, missing is the gaps below the highest held; after it, every gap of 1..N",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        const day = yield* tradingDay()
        const empty = yield* day.status
        assert.deepStrictEqual(empty.n, null)
        assert.deepStrictEqual(empty.missing, [])
        assert.isFalse(empty.complete)

        yield* day.post(
          "Stockbit",
          [...numbers(1, 3), ...numbers(5, 1_500), 2_100].map(
            (number) => [number, YP_CC] as const
          )
        )
        assert.deepStrictEqual(yield* day.missing, [
          [4, 4],
          [1_501, 2_099],
        ])
        assert.isFalse((yield* day.status).complete)

        yield* day.post("Stockbit", [], 2_500)
        const ended = yield* day.status
        assert.strictEqual(ended.n, "2500")
        assert.deepStrictEqual(yield* day.missing, [
          [4, 4],
          [1_501, 2_099],
          [2_101, 2_500],
        ])
        assert.isFalse(ended.complete)

        yield* day.post(
          "Stockbit",
          [4, ...numbers(1_501, 2_099), ...numbers(2_101, 2_500)].map(
            (number) => [number, YP_CC] as const
          )
        )
        const complete = yield* day.status
        assert.deepStrictEqual(complete.missing, [])
        assert.isTrue(complete.complete)
        assert.deepStrictEqual(complete.sources, { ajaib: 0, stockbit: 2_500 })
      })
  )

  it.effect("N is the highest end either site sent", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      yield* day.post("Ajaib", [[1, YP_CC]], 10)
      yield* day.post("Stockbit", [], 8)
      assert.strictEqual((yield* day.status).n, "10")
      yield* day.post("Stockbit", [], 12)
      assert.strictEqual((yield* day.status).n, "12")
      assert.deepStrictEqual(yield* day.missing, [[2, 12]])
    })
  )

  it.effect("a resent batch changes nothing", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      const ajaib = numbers(1, 6_000).map((number) => [number, YP_CC] as const)
      yield* day.post("Ajaib", ajaib.slice(0, 5_000))
      yield* day.post("Ajaib", ajaib.slice(5_000), 6_000)
      const stockbit = numbers(1, 1_000).map(
        (number) => [number, number % 100 === 0 ? PD_KZ : YP_CC] as const
      )
      yield* day.post("Stockbit", stockbit)
      const before = yield* day.statusText
      yield* day.post("Ajaib", ajaib.slice(0, 5_000))
      yield* day.post("Stockbit", stockbit)
      assert.strictEqual(yield* day.statusText, before)
      assert.deepStrictEqual(
        yield* day.held(100),
        Option.some({ codes: YP_CC, source: "Ajaib" as const })
      )
    })
  )

  // CODING_STANDARDS.md, "Bounded memory on a Worker": a 1.5M-trade day
  // with every other trade missing, and its tape holding just the others,
  // its chunks and tape written straight into the tables, since posting
  // 750,000 rows would take minutes.
  it.effect(
    "a day of 750,000 gaps lists its first 1,000 and counts them all",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const day = yield* tradingDay({ sql })
        const chunk = new Uint8Array(7_000)
        const record = new TextEncoder().encode("YPDCCFA")
        for (let slot = 0; slot < 1_000; slot += 2) chunk.set(record, slot * 7)
        const taped = emptyRecords()
        for (let slot = 0; slot < 1_000; slot += 2)
          putRecord(taped, slot, {
            time: 0,
            code: 0,
            price: 8_000,
            lots: 1,
            side: "buy",
            board: "RG",
            feeds: ["Ajaib"],
          })
        sql.transaction(() => {
          for (let index = 0; index < 1_500; index++) {
            sql.exec(
              "INSERT INTO broker_code_chunks VALUES (?, ?)",
              index,
              chunk
            )
            sql.exec("INSERT INTO trade_chunks VALUES (?, ?)", index, taped)
          }
          sql.exec(
            "INSERT INTO facts VALUES (?, ?)",
            TRADE_CODES_FACT,
            '["BBCA"]'
          )
        })
        yield* day.post("Ajaib", [], 1_500_000)
        const status: unknown = JSON.parse(yield* day.statusText)
        assert.nestedPropertyVal(status, "complete", false)
        assert.nestedPropertyVal(status, "missingCount", 750_000)
        assert.deepNestedPropertyVal(status, "missing[0]", ["2", "2"])
        assert.deepNestedPropertyVal(status, "missing[999]", ["2000", "2000"])
        assert.notNestedProperty(status, "missing[1000]")

        const last = yield* decodeBrokerCodesStatus(
          yield* day.statusTextAfter("after=1499000")
        )
        assert.strictEqual(last.missingCount, 750_000)
        assert.lengthOf(last.missing, 500)
        assert.deepStrictEqual(last.missing.at(-1), [
          TradeNumber.make("1500000"),
          TradeNumber.make("1500000"),
        ])
      }),
    // Each status reads the 750,000 runs between the tape's numbers.
    { timeout: 10_000 }
  )

  // CODING_STANDARDS.md, "Bounded memory on a Worker": a batch's fields are
  // checked against the tape for its own numbers, not every number between
  // its lowest and highest. Its tape is written straight into the table.
  const BUSY = 1_460_000
  // A trade every 10 ms from 09:00, as a busy day's tape runs.
  const OPEN = DateTime.toEpochMillis(wib("09:00:00"))
  // The tape's chunks, filled straight into the table.
  const fill = (sql: Sql) => {
    for (let index = 0; index < BUSY / 1_000; index++) {
      const taped = emptyRecords()
      for (let slot = 0; slot < 1_000; slot++)
        putRecord(taped, slot, {
          time: OPEN + (index * 1_000 + slot) * 10,
          code: 0,
          price: 8_000,
          lots: 1,
          side: "buy",
          board: "RG",
          feeds: ["Ajaib"],
        })
      sql.exec(
        "INSERT OR REPLACE INTO trade_chunks VALUES (?, ?)",
        index,
        taped
      )
    }
    sql.exec(
      "INSERT OR REPLACE INTO facts VALUES (?, ?)",
      TRADE_CODES_FACT,
      '["BBCA"]'
    )
  }
  it.effect(
    "checks a sparse batch's fields against its own trades",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
        const sql = counted(memorySql())
        const day = yield* tradingDay({ sql })
        yield* day.ajaibTrades(yield* day.relay, [1], "15:00:00")
        yield* TestClock.adjust("5 seconds")
        sql.transaction(() => fill(sql))
        const before = sql.usage!().rowsRead
        yield* day.post("Stockbit", [
          [1, YP_CC],
          [BUSY, YP_CC],
        ])
        // The most rows the batch reads: it reads its trades' minutes for
        // their sweeps, 6 chunks a minute here, and its fields' checks. One
        // range read of the span between its two trades read the whole busy
        // tape.
        assert.isBelow(sql.usage!().rowsRead - before, 100)
      }),
    { timeout: 30_000 }
  )

  it.effect(
    "after lists the ranges past it, clipped to start after it, and a bad one answers 400",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post(
          "Stockbit",
          [1, 10, 20].map((number) => [number, YP_CC] as const),
          30
        )
        const listed = Effect.fnUntraced(function* (search: string) {
          const status = yield* decodeBrokerCodesStatus(
            yield* day.statusTextAfter(search)
          )
          assert.strictEqual(status.missingCount, 27)
          assert.isFalse(status.complete)
          return status.missing.map(([from, to]) => [Number(from), Number(to)])
        })
        assert.deepStrictEqual(yield* listed("after=0"), [
          [2, 9],
          [11, 19],
          [21, 30],
        ])
        assert.deepStrictEqual(yield* listed("after=5"), [
          [6, 9],
          [11, 19],
          [21, 30],
        ])
        assert.deepStrictEqual(yield* listed("after=19"), [[21, 30]])
        assert.deepStrictEqual(yield* listed("after=30"), [])
        assert.strictEqual((yield* day.statusAnswer("after=x")).code, 400)
      })
  )

  // Spec apinrdw/kumora#1236: the status text against one worked out trade by
  // trade from what the two feeds sent. A failure replays from its seed.
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
    return seed / 2 ** 31
  }
  interface Sent {
    readonly ajaib: TradeCodes | undefined
    readonly stockbit: TradeCodes | undefined
    readonly fielded: boolean
  }
  // Ajaib's walk ends in the fifth chunk and Stockbit's partway through the
  // seventh. No feed sends the fourth chunk.
  const AJAIB_LAST = 4_321
  const STOCKBIT_LAST = 6_400
  const seededTrades = (seed: number) => {
    const next = random(seed)
    const sent = new Map<number, Sent>()
    for (const number of [
      ...numbers(1, 3_000),
      ...numbers(4_001, STOCKBIT_LAST),
    ]) {
      const byAjaib = number <= AJAIB_LAST && next() < 0.6
      const byStockbit = next() < 0.6
      const stockbit = next() < 0.1 ? PD_KZ : YP_CC
      if (byAjaib || byStockbit)
        sent.set(number, {
          ajaib: byAjaib ? YP_CC : undefined,
          stockbit: byStockbit ? stockbit : undefined,
          fielded: next() < 0.9,
        })
    }
    return sent
  }
  const rowsOf = (
    sent: ReadonlyMap<number, Sent>,
    feed: "ajaib" | "stockbit"
  ) =>
    [...sent].flatMap(([number, trade]) => {
      const each = trade[feed]
      return each === undefined
        ? []
        : [[number, each, trade.fielded ? FIELDS : null] as const]
    })
  const statusTextOf = (
    sent: ReadonlyMap<number, Sent>,
    day: { readonly n: number | null; readonly ended: boolean },
    after: number
  ) => {
    const isHeld = (number: number) => sent.get(number)?.fielded === true
    const last = day.n ?? Math.max(...[...sent.keys()].filter(isHeld))
    const lacking = numbers(1, last).filter((number) => !isHeld(number))
    const listed = lacking.filter((number) => number > after)
    const starts = listed.filter((number, at) => listed[at - 1] !== number - 1)
    const ends = listed.filter((number, at) => listed[at + 1] !== number + 1)
    const trades = [...sent.values()]
    const both = trades.filter((each) => each.ajaib && each.stockbit)
    const agreed = both.filter((each) => each.ajaib === each.stockbit)
    const ajaib = trades.filter((each) => each.ajaib).length
    return JSON.stringify({
      version: BrokerCodesProtocolVersion,
      day: DAY,
      n: day.n === null ? null : String(day.n),
      complete: day.n !== null && lacking.length === 0,
      missing: starts
        .map((from, at) => [String(from), String(ends[at])])
        .slice(0, 1_000),
      missingCount: lacking.length,
      sources: { ajaib, stockbit: trades.length - ajaib },
      crossCheck: day.ended
        ? {
            state: "compared",
            covered: agreed.length,
            differences: both.length - agreed.length,
          }
        : {
            state: "pending",
            walkedTo: String(rowsOf(sent, "stockbit").at(-1)![0]),
          },
      orderNumbers: { ajaib: 0, stockbit: 0, differences: 0, corrected: 0 },
    })
  }
  for (const seed of [1, 2, 3])
    it.effect(
      `answers, byte for byte, what two feeds sent of a day with gaps: seed ${seed}`,
      () =>
        Effect.gen(function* () {
          const day = yield* tradingDay()
          const sent = seededTrades(seed)
          yield* day.post("Ajaib", rowsOf(sent, "ajaib"))
          yield* day.post("Stockbit", rowsOf(sent, "stockbit"))
          const answers = Effect.fnUntraced(function* (
            n: number | null,
            ended: boolean
          ) {
            for (const after of [0, 1_234, 3_500, STOCKBIT_LAST])
              assert.strictEqual(
                yield* day.statusTextAfter(`after=${after}`),
                statusTextOf(sent, { n, ended }, after),
                `n ${n}, after ${after}`
              )
          })
          yield* answers(null, false)
          // An N below trades the day holds: inside the chunk no feed sent, then
          // at Ajaib's last.
          for (const n of [3_500, AJAIB_LAST]) {
            yield* day.post("Ajaib", [], n)
            yield* answers(n, false)
          }
          yield* day.post("Stockbit", [], STOCKBIT_LAST + 1_500)
          yield* answers(STOCKBIT_LAST + 1_500, true)
        })
    )
})

describe("the merge rules", () => {
  it.effect(
    "Ajaib replaces; Stockbit fills an absent trade or replaces its own copy, never Ajaib's",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post("Stockbit", [
          [1, YP_CC],
          [2, YP_CC],
        ])
        yield* day.post("Stockbit", [[2, PD_KZ]])
        assert.deepStrictEqual(
          yield* day.held(2),
          Option.some({ codes: PD_KZ, source: "Stockbit" as const })
        )

        yield* day.post("Ajaib", [
          [1, PD_KZ],
          [3, YP_CC],
        ])
        assert.deepStrictEqual(
          yield* day.held(1),
          Option.some({ codes: PD_KZ, source: "Ajaib" as const })
        )

        yield* day.post("Stockbit", [
          [1, YP_CC],
          [3, PD_KZ],
          [4, YP_CC],
        ])
        assert.deepStrictEqual(
          yield* day.held(1),
          Option.some({ codes: PD_KZ, source: "Ajaib" as const })
        )
        assert.deepStrictEqual(
          yield* day.held(3),
          Option.some({ codes: YP_CC, source: "Ajaib" as const })
        )
        assert.deepStrictEqual(
          yield* day.held(4),
          Option.some({ codes: YP_CC, source: "Stockbit" as const })
        )
        assert.isTrue(Option.isNone(yield* day.held(5)))
        assert.deepStrictEqual((yield* day.status).sources, {
          ajaib: 2,
          stockbit: 2,
        })
      })
  )
})

// Spec apinrdw/kumora#627, "Slice 1": HOPE's trades 8799–8801 on
// 2026-11-20 and their order numbers, as Stockbit sent them
// (sb-HOPE-2026-11-20 on research/order-number-routes).
describe("a day's order numbers", () => {
  const orders = (buy: number, sell: number): OrderNumbers => [
    OrderNumber.make(buy),
    OrderNumber.make(sell),
  ]
  const HOPE_8799 = orders(276_574, 53_352)
  const HOPE_8800 = orders(276_574, 125_666)
  const HOPE_8801 = orders(276_574, 79_327)

  it.effect(
    "Stockbit's agreeing marks both, differing replaces Ajaib's and counts one corrected difference, and fills a trade Ajaib's lack",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post("Ajaib", [
          [1, YP_CC, null, HOPE_8799],
          [2, YP_CC, null, HOPE_8800],
          [3, YP_CC],
        ])
        assert.deepStrictEqual(yield* day.orderNumbers, {
          ajaib: 2,
          stockbit: 0,
          differences: 0,
          corrected: 0,
        })
        const stockbit = [
          [1, YP_CC, FIELDS, HOPE_8799],
          [2, YP_CC, FIELDS, HOPE_8801],
          [3, YP_CC, FIELDS, HOPE_8801],
        ] as const
        yield* day.post("Stockbit", stockbit)
        const counts = { ajaib: 1, stockbit: 2, differences: 1, corrected: 1 }
        assert.deepStrictEqual(yield* day.orderNumbers, counts)
        assert.deepStrictEqual(
          yield* day.heldOrders(1),
          Option.some({ orders: HOPE_8799, source: "both" as const })
        )
        assert.deepStrictEqual(
          yield* day.heldOrders(2),
          Option.some({ orders: HOPE_8801, source: "Stockbit" as const })
        )
        assert.deepStrictEqual(
          yield* day.heldOrders(3),
          Option.some({ orders: HOPE_8801, source: "Stockbit" as const })
        )
        assert.isTrue(Option.isNone(yield* day.heldOrders(4)))

        // A resent batch counts nothing twice.
        const before = yield* day.statusText
        yield* day.post("Stockbit", stockbit)
        assert.strictEqual(yield* day.statusText, before)
        assert.deepStrictEqual(yield* day.orderNumbers, counts)
      })
  )

  it.effect(
    "Ajaib's never replace Stockbit's, counting a corrected difference when they differ, however often they are sent",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post("Stockbit", [
          [1, YP_CC, FIELDS, HOPE_8799],
          [2, YP_CC, FIELDS, HOPE_8801],
        ])
        yield* day.post("Ajaib", [
          [1, YP_CC, null, HOPE_8799],
          [2, YP_CC, null, HOPE_8800],
        ])
        assert.deepStrictEqual(yield* day.orderNumbers, {
          ajaib: 1,
          stockbit: 1,
          differences: 1,
          corrected: 1,
        })
        assert.deepStrictEqual(
          yield* day.heldOrders(2),
          Option.some({ orders: HOPE_8801, source: "Stockbit" as const })
        )
        const before = yield* day.statusText
        yield* day.post("Ajaib", [[2, YP_CC, null, HOPE_8800]])
        assert.strictEqual(yield* day.statusText, before)

        // Ajaib's differing from an agreed copy leaves Stockbit's, and
        // agreeing again clears the difference.
        yield* day.post("Ajaib", [[1, YP_CC, null, HOPE_8800]])
        assert.deepStrictEqual(
          yield* day.heldOrders(1),
          Option.some({ orders: HOPE_8799, source: "Stockbit" as const })
        )
        yield* day.post("Ajaib", [
          [1, YP_CC, null, HOPE_8799],
          [2, YP_CC, null, HOPE_8801],
        ])
        assert.deepStrictEqual(yield* day.orderNumbers, {
          ajaib: 2,
          stockbit: 0,
          differences: 0,
          corrected: 0,
        })
      })
  )

  // A day walked while Ajaib's stood: its fact has no `corrected`, and its
  // differing trade a `D` record of Ajaib's.
  it.effect("a Stockbit row corrects a difference Ajaib's once stood in", () =>
    Effect.gen(function* () {
      const sql = memorySql()
      const day = yield* tradingDay({ sql })
      yield* day.post("Ajaib", [
        [1, YP_CC, null, HOPE_8800],
        [2, YP_CC, null, HOPE_8800],
      ])
      const [row] = sql.exec("SELECT orders FROM order_number_chunks")
      const records = new Uint8Array(row!.orders as Uint8Array)
      records[8] = "D".charCodeAt(0)
      records[17] = "D".charCodeAt(0)
      sql.exec("UPDATE order_number_chunks SET orders = ?", records)
      sql.exec(
        "UPDATE facts SET value = ? WHERE key = 'order-numbers'",
        JSON.stringify({ ajaib: 2, stockbit: 0, differences: 2 })
      )
      assert.deepStrictEqual(yield* day.orderNumbers, {
        ajaib: 2,
        stockbit: 0,
        differences: 2,
        corrected: 0,
      })
      yield* day.post("Ajaib", [[1, YP_CC, null, HOPE_8800]])
      assert.strictEqual((yield* day.orderNumbers).differences, 2)
      yield* day.post("Stockbit", [
        [1, YP_CC, FIELDS, HOPE_8801],
        [2, YP_CC, FIELDS, HOPE_8800],
      ])
      assert.deepStrictEqual(yield* day.orderNumbers, {
        ajaib: 1,
        stockbit: 1,
        differences: 1,
        corrected: 1,
      })
      assert.deepStrictEqual(
        yield* day.heldOrders(1),
        Option.some({ orders: HOPE_8801, source: "Stockbit" as const })
      )
    })
  )

  it.effect("Stockbit's newest replaces an agreed or corrected copy", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      yield* day.post("Ajaib", [[1, YP_CC, null, HOPE_8799]])
      yield* day.post("Stockbit", [[1, YP_CC, FIELDS, HOPE_8799]])
      for (const newest of [HOPE_8800, HOPE_8801]) {
        yield* day.post("Stockbit", [[1, YP_CC, FIELDS, newest]])
        assert.deepStrictEqual(
          yield* day.heldOrders(1),
          Option.some({ orders: newest, source: "Stockbit" as const })
        )
        assert.deepStrictEqual(yield* day.orderNumbers, {
          ajaib: 0,
          stockbit: 1,
          differences: 1,
          corrected: 1,
        })
      }
    })
  )

  it.effect(
    "never decide whether the day is complete or which trades are missing",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post(
          "Stockbit",
          [
            [1, YP_CC, FIELDS, HOPE_8799],
            [2, YP_CC],
            [3, YP_CC, null, HOPE_8801],
          ],
          4
        )
        const status = yield* day.status
        assert.isFalse(status.complete)
        assert.deepStrictEqual(yield* day.missing, [[3, 4]])
        yield* day.post("Stockbit", [
          [3, YP_CC],
          [4, YP_CC],
        ])
        const complete = yield* day.status
        assert.isTrue(complete.complete)
        assert.deepStrictEqual(complete.orderNumbers, {
          ajaib: 0,
          stockbit: 2,
          differences: 0,
          corrected: 0,
        })
      })
  )

  it.effect(
    "a day whose batches carry none never gets their table, and counts none",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const day = yield* tradingDay({ sql })
        yield* day.post("Ajaib", [[1, YP_CC]], 1)
        yield* day.post("Stockbit", [[1, YP_CC]], 1)
        const tables = () =>
          sql
            .exec("SELECT name FROM sqlite_schema WHERE type = 'table'")
            .map((row) => String(row.name))
        assert.notInclude(tables(), "order_number_chunks")
        assert.deepStrictEqual(yield* day.orderNumbers, {
          ajaib: 0,
          stockbit: 0,
          differences: 0,
          corrected: 0,
        })
        assert.isTrue(Option.isNone(yield* day.heldOrders(1)))

        yield* day.post("Stockbit", [[1, YP_CC, FIELDS, HOPE_8799]])
        assert.include(tables(), "order_number_chunks")
      })
  )
})

// The held order numbers an admin reads for research (ADR 0141): each held
// trade's buy and sell order numbers and its source byte's letter, a page at
// a time by trade number.
describe("a day's held order numbers page", () => {
  const orders = (buy: number, sell: number): OrderNumbers => [
    OrderNumber.make(buy),
    OrderNumber.make(sell),
  ]

  it.effect(
    "answers each held trade with its source's letter: a C record carries Stockbit's numbers, Ajaib's not being kept",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post("Ajaib", [
          [1, YP_CC, null, orders(276_574, 53_352)],
          [2, YP_CC, null, orders(276_574, 125_666)],
          [3, YP_CC],
          [4, YP_CC, null, orders(11, 12)],
        ])
        yield* day.post("Stockbit", [
          [1, YP_CC, FIELDS, orders(276_574, 53_352)],
          [2, YP_CC, FIELDS, orders(276_574, 79_327)],
          [3, YP_CC, FIELDS, orders(276_574, 79_327)],
          [5, YP_CC, FIELDS],
        ])
        assert.deepStrictEqual(yield* day.orderNumbersAnswer(), {
          code: 200,
          body: {
            day: "2026-11-09",
            after: 0,
            next: null,
            rows: [
              [1, 276_574, 53_352, "B"],
              [2, 276_574, 79_327, "C"],
              [3, 276_574, 79_327, "S"],
              [4, 11, 12, "A"],
            ],
          },
        })
      })
  )

  it.effect(
    "pages by trade number across chunks, `next` the cursor until the last chunk is read",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post(
          "Stockbit",
          [998, 999, 1_000, 1_001, 2_500].map(
            (number) =>
              [number, YP_CC, FIELDS, orders(number, number + 1)] as const
          )
        )
        const page = (search: string) =>
          Effect.map(day.orderNumbersAnswer(search), ({ body }) => body)
        assert.deepStrictEqual(yield* page("limit=3"), {
          day: "2026-11-09",
          after: 0,
          next: 1_000,
          rows: [
            [998, 998, 999, "S"],
            [999, 999, 1_000, "S"],
            [1_000, 1_000, 1_001, "S"],
          ],
        })
        assert.deepStrictEqual(yield* page("after=1000&limit=3"), {
          day: "2026-11-09",
          after: 1_000,
          next: null,
          rows: [
            [1_001, 1_001, 1_002, "S"],
            [2_500, 2_500, 2_501, "S"],
          ],
        })
        assert.deepStrictEqual((yield* page("after=2500")).rows, [])
      })
  )

  it.effect("answers no rows on a day whose batches carried none", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      yield* day.post("Ajaib", [[1, YP_CC]], 1)
      assert.deepStrictEqual((yield* day.orderNumbersAnswer()).body, {
        day: "2026-11-09",
        after: 0,
        next: null,
        rows: [],
      })
    })
  )

  it.effect("refuses a bad cursor or limit with 400", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      for (const search of ["after=x", "limit=0", "limit=50001", "limit=2.5"])
        assert.strictEqual(
          (yield* day.orderNumbersAnswer(search)).code,
          400,
          search
        )
    })
  )
})

describe("the cross-check", () => {
  it.effect("is none on a day Ajaib supplied nothing, ended or not", () =>
    Effect.gen(function* () {
      const day = yield* tradingDay()
      yield* day.post("Stockbit", [[1, YP_CC]])
      assert.deepStrictEqual((yield* day.status).crossCheck, { state: "none" })
      yield* day.post("Stockbit", [], 1)
      assert.deepStrictEqual((yield* day.status).crossCheck, { state: "none" })
    })
  )

  it.effect(
    "is pending at Stockbit's walk position, then compared with covered and difference counts on Stockbit's end",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        yield* day.post(
          "Ajaib",
          numbers(1, 2_000)
            .filter((number) => number !== 7)
            .map((number) => [number, YP_CC] as const),
          2_000
        )
        assert.deepStrictEqual((yield* day.status).crossCheck, {
          state: "pending",
          walkedTo: TradeNumber.make("0"),
        })

        // Stockbit disagrees on 10 and 1,500 and fills 7, which Ajaib lacked.
        const stockbit = numbers(1, 2_000).map(
          (number) =>
            [number, number === 10 || number === 1_500 ? PD_KZ : YP_CC] as const
        )
        yield* day.post("Stockbit", stockbit.slice(0, 1_000))
        assert.deepStrictEqual((yield* day.status).crossCheck, {
          state: "pending",
          walkedTo: TradeNumber.make("1000"),
        })
        yield* day.post("Stockbit", stockbit.slice(1_000))
        yield* day.post("Stockbit", [], 2_000)
        const status = yield* day.status
        assert.deepStrictEqual(status.crossCheck, {
          state: "compared",
          covered: 1_997,
          differences: 2,
        })
        assert.isTrue(status.complete)
        assert.deepStrictEqual(status.sources, { ajaib: 1_999, stockbit: 1 })
      })
  )

  it.effect(
    "compares Ajaib's rows against Stockbit's ended walk when Ajaib arrives later, counting only trades both sent",
    () =>
      Effect.gen(function* () {
        const day = yield* tradingDay()
        // Stockbit's walk ends first, without trade 7.
        yield* day.post(
          "Stockbit",
          numbers(1, 2_000)
            .filter((number) => number !== 7)
            .map((number) => [number, YP_CC] as const),
          2_000
        )
        assert.deepStrictEqual((yield* day.status).crossCheck, {
          state: "none",
        })

        // Ajaib disagrees on 10 and 1,500 and sends 7, which Stockbit lacked.
        yield* day.post(
          "Ajaib",
          numbers(1, 2_000).map(
            (number) =>
              [
                number,
                number === 10 || number === 1_500 ? PD_KZ : YP_CC,
              ] as const
          ),
          2_000
        )
        const status = yield* day.status
        assert.deepStrictEqual(status.crossCheck, {
          state: "compared",
          covered: 1_997,
          differences: 2,
        })
        assert.deepStrictEqual(status.sources, { ajaib: 2_000, stockbit: 0 })
        assert.deepStrictEqual(
          yield* day.held(10),
          Option.some({ codes: PD_KZ, source: "Ajaib" as const })
        )

        // A resent Ajaib batch counts nothing twice.
        yield* day.post("Ajaib", [
          [10, PD_KZ],
          [11, YP_CC],
        ])
        assert.deepStrictEqual((yield* day.status).crossCheck, {
          state: "compared",
          covered: 1_997,
          differences: 2,
        })
      })
  )
})

describe("the cross-check of a replaced Ajaib copy", () => {
  it.effect(
    "compares Ajaib's replacement against Stockbit's copy of a trade it differed on",
    () =>
      Effect.gen(function* () {
        const ZZ_AK = codes("ZZ", "AK")
        const day = yield* tradingDay()
        yield* day.post("Ajaib", [[1, YP_CC]], 1)
        yield* day.post("Stockbit", [[1, PD_KZ]], 1)
        const compared = (covered: number, differences: number) => ({
          state: "compared" as const,
          covered,
          differences,
        })
        assert.deepStrictEqual((yield* day.status).crossCheck, compared(0, 1))

        // Another copy that still differs, then Stockbit's own.
        yield* day.post("Ajaib", [[1, ZZ_AK]])
        assert.deepStrictEqual((yield* day.status).crossCheck, compared(0, 1))
        yield* day.post("Ajaib", [[1, PD_KZ]])
        assert.deepStrictEqual((yield* day.status).crossCheck, compared(1, 0))
        assert.deepStrictEqual(
          yield* day.held(1),
          Option.some({ codes: PD_KZ, source: "Ajaib" as const })
        )

        // Both in one batch: the last copy is the one compared.
        yield* day.post("Ajaib", [
          [1, PD_KZ],
          [1, YP_CC],
        ])
        assert.deepStrictEqual((yield* day.status).crossCheck, compared(0, 1))
        yield* day.post("Ajaib", [
          [1, ZZ_AK],
          [1, PD_KZ],
        ])
        assert.deepStrictEqual((yield* day.status).crossCheck, compared(1, 0))
      })
  )
})

describe("a sealed day", () => {
  it.effect(
    "takes broker codes, and every recorded day answer stays byte-identical",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
        const day = yield* tradingDay()
        const socket = yield* day.relay
        yield* day.ajaibTrades(socket, numbers(1, 30), "15:00:00")
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* day.alarm
        assert.lengthOf(day.indexed, 1)

        const resources: ReadonlyArray<RecordedResource> = [
          { _tag: "Codes" },
          { _tag: "Tape", at: wib("17:00:00") },
          { _tag: "Candles", code: StockCode.make("BBCA") },
          {
            _tag: "Book",
            code: StockCode.make("BBCA"),
            minute: wib("15:00:00"),
          },
          { _tag: "Gaps" },
        ]
        const answers = Effect.forEach(resources, (resource) =>
          Effect.gen(function* () {
            const response = yield* day.day
              .recorded(resource)
              .pipe(Effect.provide(env))
            return {
              status: response.status,
              headers: [...response.headers.entries()],
              body: yield* Effect.promise(() => response.text()),
            }
          })
        )
        const before = yield* answers
        const codesAt = day.day
          .recorded({
            _tag: "BrokerCodes",
            at: wib("17:00:00"),
          })
          .pipe(Effect.provide(env))
        yield* codesAt

        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        yield* day.post(
          "Ajaib",
          numbers(1, 30).map((number) => [number, YP_CC] as const),
          30
        )
        yield* day.post("Stockbit", [[1, PD_KZ]], 30)
        yield* codesAt
        assert.isTrue((yield* day.status).complete)
        assert.deepStrictEqual(yield* answers, before)
        assert.lengthOf(day.indexed, 1)
      })
  )
})

// apinrdw/kumora#425: a trade is held once the day has its codes and its
// fields, from the tape or a walk's row.
describe("the trades a sealed tape lacks", () => {
  const TLKM: TradeFields = {
    time: wib("14:00:00"),
    code: StockCode.make("TLKM"),
    price: 3_510,
    lots: 0.5,
    board: "NG",
    side: "sell",
  }
  const ASII: TradeFields = {
    time: wib("14:30:00"),
    code: StockCode.make("ASII"),
    price: 5_000,
    lots: 3,
    board: "RG",
    side: "none",
  }
  const HOLES = [5, 12, 13]

  // Trades 1..20 at 15:00 but for the holes, sealed at 17:00.
  const holedDay = Effect.gen(function* () {
    yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
    const day = yield* tradingDay()
    const socket = yield* day.relay
    yield* day.ajaibTrades(
      socket,
      numbers(1, 20).filter((number) => !HOLES.includes(number)),
      "15:00:00"
    )
    yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
    yield* day.alarm
    yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
    return day
  })
  const walkTrades = (day: Effect.Success<typeof holedDay>) =>
    Effect.sync(() =>
      day.sql
        .exec("SELECT * FROM walk_trades ORDER BY number")
        .map((row) => ({ ...row }))
    )
  const codesComplete = (day: Effect.Success<typeof holedDay>) =>
    Effect.gen(function* () {
      const response = yield* day.day
        .recorded({
          _tag: "BrokerCodes",
          at: wib("17:00:00"),
        })
        .pipe(Effect.provide(env))
      const text = yield* Effect.promise(() => response.text())
      return (yield* decodeRecordedBrokerCodes(text)).complete
    })

  it.effect(
    "keeps a walk's fields for those trades alone, the first row stored for each",
    () =>
      Effect.gen(function* () {
        const day = yield* holedDay
        yield* day.post(
          "Ajaib",
          numbers(1, 20).map((number) => [number, YP_CC, TLKM] as const),
          20
        )
        yield* day.post(
          "Stockbit",
          [5, 12, 13, 14].map((number) => [number, YP_CC, ASII] as const)
        )
        assert.deepStrictEqual(
          yield* walkTrades(day),
          HOLES.map((number) => ({
            number,
            code: "TLKM",
            price: 3_510,
            lots: 0.5,
            board: "NG",
          }))
        )
        const status = yield* day.status
        assert.isTrue(status.complete)
        assert.deepStrictEqual(status.missing, [])
      })
  )

  it.effect(
    "stores the codes of a row without fields, and lists its trade as missing until a walk row fills it, its codes complete throughout",
    () =>
      Effect.gen(function* () {
        const day = yield* holedDay
        yield* day.post(
          "Ajaib",
          numbers(1, 20).map((number) => [number, YP_CC, null] as const),
          20
        )
        assert.isTrue(yield* codesComplete(day))
        assert.deepStrictEqual(yield* walkTrades(day), [])
        const holed = yield* day.status
        assert.isFalse(holed.complete)
        assert.deepStrictEqual(yield* day.missing, [
          [5, 5],
          [12, 13],
        ])
        assert.strictEqual(holed.missingCount, 3)
        assert.deepStrictEqual(holed.sources, { ajaib: 20, stockbit: 0 })
        assert.isTrue(yield* codesComplete(day))

        yield* day.post("Stockbit", [[12, YP_CC, ASII]])
        assert.deepStrictEqual(yield* day.missing, [
          [5, 5],
          [13, 13],
        ])
        assert.strictEqual((yield* day.status).missingCount, 2)
        assert.isTrue(yield* codesComplete(day))

        yield* day.post(
          "Stockbit",
          [5, 13].map((n) => [n, YP_CC, TLKM] as const)
        )
        assert.isTrue((yield* day.status).complete)
      })
  )
})

describe("a recorded day's broker codes answer", () => {
  // A day of 250 Ajaib trades at 15:00, sealed at 17:00.
  const sealedDay = Effect.gen(function* () {
    yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
    const day = yield* tradingDay()
    const socket = yield* day.relay
    yield* day.ajaibTrades(socket, numbers(1, 250), "15:00:00")
    yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
    yield* day.alarm
    yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
    return day
  })
  type SealedDay = Effect.Success<typeof sealedDay>
  const answerOf = Effect.fnUntraced(function* (
    day: SealedDay,
    resource: RecordedResource
  ) {
    const response = yield* day.day.recorded(resource).pipe(Effect.provide(env))
    assert.strictEqual(response.status, 200)
    return {
      cache: response.headers.get("Cache-Control"),
      text: yield* Effect.promise(() => response.text()),
    }
  })
  const codesAt = Effect.fnUntraced(function* (
    day: SealedDay,
    at: DateTime.Utc,
    before?: TradeNumber
  ) {
    const answer = yield* answerOf(
      day,
      before === undefined
        ? { _tag: "BrokerCodes", at }
        : { _tag: "BrokerCodes", at, before }
    )
    return { ...answer, body: yield* decodeRecordedBrokerCodes(answer.text) }
  })
  const CURSOR = wib("17:00:00")

  it.effect(
    "holds the codes of the tape's trades at the same cursor, a trade without codes absent",
    () =>
      Effect.gen(function* () {
        const day = yield* sealedDay
        yield* day.post("Ajaib", [
          ...numbers(1, 10).map((number) => [number, PD_KZ] as const),
          ...numbers(51, 60).map((number) => [number, YP_CC] as const),
        ])
        yield* day.post("Stockbit", [[250, PD_KZ]])
        const tape = yield* decodeRecordedTape(
          (yield* answerOf(day, { _tag: "Tape", at: CURSOR })).text
        )
        const shown = new Set(tape.trades.map((trade) => trade.tradeNumber))
        assert.strictEqual(shown.size, 200)

        const { body } = yield* codesAt(day, CURSOR)
        assert.deepStrictEqual(body.codes, [
          ...numbers(51, 60).map(
            (number) => [TradeNumber.make(String(number)), YP_CC] as const
          ),
          [TradeNumber.make("250"), PD_KZ] as const,
        ])
        for (const [tradeNumber] of body.codes)
          assert.isTrue(shown.has(tradeNumber), tradeNumber)
      })
  )

  it.effect(
    "holds the codes of the tape's trades below the same `before`, inside one instant",
    () =>
      Effect.gen(function* () {
        const day = yield* sealedDay
        yield* day.post(
          "Ajaib",
          numbers(1, 250).map((number) => [number, YP_CC] as const)
        )
        const before = TradeNumber.make("51")
        const tape = yield* decodeRecordedTape(
          (yield* answerOf(day, { _tag: "Tape", at: CURSOR, before })).text
        )
        const { body } = yield* codesAt(day, CURSOR, before)
        assert.deepStrictEqual(
          tape.trades.map((trade) => trade.tradeNumber),
          numbers(1, 50).map((number) => TradeNumber.make(String(number)))
        )
        assert.deepStrictEqual(
          body.codes.map(([tradeNumber]) => tradeNumber),
          tape.trades.map((trade) => trade.tradeNumber)
        )
      })
  )

  it.effect(
    "is not stored while the day is incomplete, and never immutable once complete",
    () =>
      Effect.gen(function* () {
        const day = yield* sealedDay
        yield* day.post(
          "Ajaib",
          numbers(1, 249).map((number) => [number, YP_CC] as const),
          250
        )
        const incomplete = yield* codesAt(day, CURSOR)
        assert.isFalse((yield* day.status).complete)
        assert.isFalse(incomplete.body.complete)
        assert.strictEqual(incomplete.cache, "no-store")

        yield* day.post("Ajaib", [[250, YP_CC]])
        const complete = yield* codesAt(day, CURSOR)
        assert.isTrue((yield* day.status).complete)
        assert.isTrue(complete.body.complete)
        assert.lengthOf(complete.body.codes, 200)
        assert.notInclude(complete.cache ?? "", "immutable")
      })
  )

  it.effect("answers an empty list for a day with no codes", () =>
    Effect.gen(function* () {
      const day = yield* sealedDay
      const answer = yield* codesAt(day, CURSOR)
      assert.strictEqual(answer.text, '{"codes":[],"complete":false}')
      assert.strictEqual(answer.cache, "no-store")
    })
  )
})

// Spec apinrdw/kumora#554, "`codesComplete` in `facts`".
describe("a day's codes-complete fact", () => {
  const CURSOR = wib("17:00:00")
  // `sql`, each statement's text kept in `queries`.
  const watched = (sql: Sql) => {
    const queries: Array<string> = []
    return {
      queries,
      sql: {
        exec: (query, ...bindings) => {
          queries.push(query)
          return sql.exec(query, ...bindings)
        },
        transaction: (write) => sql.transaction(write),
      } satisfies Sql,
    }
  }
  // The statements that read the chunks in order, as a scan does.
  const scans = (queries: ReadonlyArray<string>) =>
    queries.filter((query) =>
      /FROM broker_code_chunks WHERE chunk >/.test(query)
    )
  const factOf = (sql: Sql) =>
    sql
      .exec("SELECT value FROM facts WHERE key = 'codes-complete'")
      .map((row) => String(row.value))
  // A day of 250 Ajaib trades at 15:00, sealed at 17:00, on `sql`.
  const sealedDay = (sql = memorySql()) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
      const day = yield* tradingDay({ sql })
      const socket = yield* day.relay
      yield* day.ajaibTrades(socket, numbers(1, 250), "15:00:00")
      yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
      yield* day.alarm
      yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
      return day
    })
  const completeOf = Effect.fnUntraced(function* (
    day: Effect.Success<ReturnType<typeof tradingDay>>
  ) {
    const response = yield* day.day
      .recorded({
        _tag: "BrokerCodes",
        at: CURSOR,
      })
      .pipe(Effect.provide(env))
    const text = yield* Effect.promise(() => response.text())
    return (yield* decodeRecordedBrokerCodes(text)).complete
  })

  it.effect(
    "is set by the batch that completes the codes and cleared by the batch that raises N",
    () =>
      Effect.gen(function* () {
        const day = yield* sealedDay()
        assert.deepStrictEqual(factOf(day.sql), ["false"])
        yield* day.post(
          "Ajaib",
          numbers(1, 249).map((number) => [number, YP_CC] as const),
          250
        )
        assert.deepStrictEqual(factOf(day.sql), ["false"])
        assert.isFalse(yield* completeOf(day))

        yield* day.post("Ajaib", [[250, YP_CC]])
        assert.deepStrictEqual(factOf(day.sql), ["true"])
        assert.isTrue(yield* completeOf(day))

        yield* day.post("Ajaib", [], 251)
        assert.deepStrictEqual(factOf(day.sql), ["false"])
        assert.isFalse(yield* completeOf(day))
      })
  )

  it.effect(
    "lands in the batch's transaction: a batch whose fact write fails keeps none of its codes",
    () =>
      Effect.gen(function* () {
        const day = yield* sealedDay()
        day.sql.exec(
          `CREATE TRIGGER fails BEFORE INSERT ON facts
          WHEN NEW.key = 'codes-complete'
          BEGIN SELECT RAISE(ABORT, 'disk full'); END`
        )
        const posted = yield* Effect.exit(
          day.post(
            "Ajaib",
            numbers(1, 250).map((number) => [number, YP_CC] as const),
            250
          )
        )
        assert.isTrue(posted._tag === "Failure")
        assert.isTrue(Option.isNone(yield* day.held(1)))
        assert.deepStrictEqual(factOf(day.sql), ["false"])
      })
  )

  it.effect(
    "answers a restarted object from the fact, reading no chunk in order",
    () =>
      Effect.gen(function* () {
        const base = memorySql()
        const day = yield* sealedDay(base)
        yield* day.post(
          "Ajaib",
          numbers(1, 250).map((number) => [number, YP_CC] as const),
          250
        )
        const { queries, sql } = watched(base)
        const restarted = yield* tradingDay({ sql })
        queries.length = 0
        assert.isTrue(yield* completeOf(restarted))
        assert.deepStrictEqual(scans(queries), [])
      })
  )

  it.effect(
    "is written once by the first answer on a day whose batches came before it",
    () =>
      Effect.gen(function* () {
        const base = memorySql()
        const day = yield* sealedDay(base)
        yield* day.post(
          "Ajaib",
          numbers(1, 250).map((number) => [number, YP_CC] as const),
          250
        )
        base.exec("DELETE FROM facts WHERE key = 'codes-complete'")
        const { queries, sql } = watched(base)
        const restarted = yield* tradingDay({ sql })
        assert.isTrue(yield* completeOf(restarted))
        assert.deepStrictEqual(factOf(base), ["true"])

        queries.length = 0
        assert.isTrue(yield* completeOf(restarted))
        assert.deepStrictEqual(scans(queries), [])
      })
  )

  it.effect("is written by the seal, from codes that came before it", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
      const day = yield* tradingDay()
      const socket = yield* day.relay
      yield* day.ajaibTrades(socket, numbers(1, 250), "15:00:00")
      yield* day.post(
        "Ajaib",
        numbers(1, 250).map((number) => [number, YP_CC] as const),
        250
      )
      day.sql.exec("DELETE FROM facts WHERE key = 'codes-complete'")
      yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
      yield* day.alarm
      assert.deepStrictEqual(factOf(day.sql), ["true"])
    })
  )
})

// Spec apinrdw/kumora#554, "The tape summary": a sealed relay day's status
// reads which numbers its tape holds from a summary the seal wrote.
describe("a sealed relay day's tape summary", () => {
  // A hole, a run across a chunk's edge that a walk row splits, a whole
  // chunk, and the numbers past the tape's last.
  const TAPED = numbers(1, 3_500).filter(
    (number) =>
      number !== 5 &&
      !(number >= 998 && number <= 1_003) &&
      !(number >= 2_001 && number <= 3_000)
  )
  const WALKED = [999]
  const N = 4_000

  it.effect(
    "answers the status a scan of the tape answers, reading no trade",
    () =>
      Effect.gen(function* () {
        const base = memorySql()
        const statements: Array<string> = []
        const sql: Sql = {
          exec: (query, ...bindings) => {
            statements.push(query)
            return base.exec(query, ...bindings)
          },
          transaction: (write) => base.transaction(write),
        }
        yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        yield* day.ajaibTrades(yield* day.relay, TAPED, "15:00:00")
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* day.alarm
        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        yield* day.post(
          "Ajaib",
          numbers(1, N).map((number) =>
            WALKED.includes(number)
              ? ([number, YP_CC] as const)
              : ([number, YP_CC, null] as const)
          ),
          N
        )
        const answers = Effect.all([
          day.statusText,
          day.statusTextAfter("after=2500"),
        ])

        statements.length = 0
        const summarized = yield* answers
        assert.deepStrictEqual(
          statements.filter((query) => /\bFROM trade(s|_chunks)\b/.test(query)),
          []
        )
        assert.deepStrictEqual(yield* day.missing, [
          [5, 5],
          [998, 998],
          [1_000, 1_003],
          [2_001, 3_000],
          [3_501, 4_000],
        ])

        base.exec("DELETE FROM facts WHERE key = 'tape-summary'")
        assert.deepStrictEqual(yield* answers, summarized)
      })
  )
})

// Spec apinrdw/kumora#554, "The tape summary": a walk day, a day sealed
// before the summary and a relay day before its seal.
describe("the tape summary of other days", () => {
  // The SQL a day ran, and the statements of it that read the tape.
  const watched = (base: Sql) => {
    const statements: Array<string> = []
    const sql: Sql = {
      exec: (query, ...bindings) => {
        statements.push(query)
        return base.exec(query, ...bindings)
      },
      transaction: (write) => base.transaction(write),
    }
    const tapeReads = Effect.sync(() => {
      const reads = statements.filter((query) =>
        /\bFROM trade(s|_chunks)\b/.test(query)
      )
      statements.length = 0
      return reads.length
    })
    return { sql, tapeReads }
  }
  const unsummarize = (base: Sql) =>
    Effect.sync(() => {
      base.exec("DELETE FROM tape_summary")
      base.exec("DELETE FROM facts WHERE key = 'tape-summary'")
    })
  const HISTORY = WibDate.make("2026-10-01")
  const WALK_FIELDS: TradeFields = { ...FIELDS, time: wib("10:00:00", HISTORY) }
  const walked = (taped: ReadonlyArray<number>) =>
    taped.map((number) => [number, YP_CC, WALK_FIELDS] as const)

  // A walk day's two Ajaib batches: the second fills part of a hole in a
  // chunk the first touched, and sends codes without fields past its tape.
  // `before` runs between them.
  const walkDay = Effect.fnUntraced(function* (
    before: (base: Sql) => Effect.Effect<void>
  ) {
    const base = memorySql()
    const { sql, tapeReads } = watched(base)
    yield* TestClock.setTime(wib("19:00:00", HISTORY).epochMilliseconds)
    const day = yield* tradingDay({ sql, date: HISTORY })
    yield* day.post(
      "Ajaib",
      walked(
        numbers(1, 1_500).filter(
          (number) => number !== 5 && !(number >= 998 && number <= 1_003)
        )
      )
    )
    yield* before(base)
    yield* day.post(
      "Ajaib",
      [
        ...walked([1_001, 1_002, ...numbers(2_501, 3_500)]),
        ...numbers(3_501, 4_000).map(
          (number) => [number, YP_CC, null] as const
        ),
      ],
      4_000
    )
    return { base, day, tapeReads }
  })

  for (const [name, before] of [
    ["a walk day", () => Effect.void],
    ["a walk day whose tape was stored before the summary", unsummarize],
  ] as const)
    it.effect(
      `answers ${name}'s status a scan of its tape answers, reading no trade`,
      () =>
        Effect.gen(function* () {
          const { base, day, tapeReads } = yield* walkDay(before)
          const answers = Effect.all([
            day.statusText,
            day.statusTextAfter("after=1002"),
          ])

          yield* tapeReads
          const summarized = yield* answers
          assert.strictEqual(yield* tapeReads, 0)
          assert.deepStrictEqual(yield* day.missing, [
            [5, 5],
            [998, 1_000],
            [1_003, 1_003],
            [1_501, 2_500],
            [3_501, 4_000],
          ])

          yield* unsummarize(base)
          assert.deepStrictEqual(yield* answers, summarized)
        })
    )

  it.effect(
    "builds a day sealed before the summary at its first status pass, and reads it after",
    () =>
      Effect.gen(function* () {
        const base = memorySql()
        yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
        const relayDay = yield* tradingDay({ sql: base })
        yield* relayDay.ajaibTrades(
          yield* relayDay.relay,
          numbers(1, 2_500).filter((number) => number !== 1_200),
          "15:00:00"
        )
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* relayDay.alarm
        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        yield* relayDay.post(
          "Ajaib",
          numbers(1, 3_000).map((number) => [number, YP_CC, null] as const),
          3_000
        )
        const statusOf = (day: typeof relayDay) =>
          Effect.all([day.statusText, day.statusTextAfter("after=1500")])
        const summarized = yield* statusOf(relayDay)
        yield* unsummarize(base)

        const { sql, tapeReads } = watched(base)
        const day = yield* tradingDay({ sql })
        yield* tapeReads
        assert.deepStrictEqual(yield* statusOf(day), summarized)
        assert.isAbove(yield* tapeReads, 0)
        assert.deepStrictEqual(yield* statusOf(day), summarized)
        assert.strictEqual(yield* tapeReads, 0)
      })
  )

  it.effect("scans a relay day's tape before its seal", () =>
    Effect.gen(function* () {
      const base = memorySql()
      const { sql, tapeReads } = watched(base)
      yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
      const day = yield* tradingDay({ sql })
      yield* day.ajaibTrades(yield* day.relay, numbers(1, 10), "15:00:00")
      yield* TestClock.adjust("70 seconds")
      yield* day.post(
        "Ajaib",
        numbers(1, 11).map((number) => [number, YP_CC, null] as const),
        12
      )
      yield* tapeReads
      assert.deepStrictEqual(yield* day.missing, [[11, 12]])
      assert.isAbove(yield* tapeReads, 0)
      assert.deepStrictEqual(
        base.exec(
          "SELECT (SELECT count(*) FROM tape_summary) AS rows, (SELECT count(*) FROM facts WHERE key = 'tape-summary') AS facts"
        ),
        [{ rows: 0, facts: 0 }]
      )
    })
  )
})

// Spec apinrdw/kumora#437, "A History walk day becomes a recorded day".
describe("a day with no tape", () => {
  const HISTORY = WibDate.make("2026-10-01")
  const at = (time: string) => wib(time, HISTORY)
  // Three trades of the History day as a walk sends them: two BBCA in one
  // minute, a buy and a sell, and a TLKM print a minute later.
  const WALKED: ReadonlyArray<readonly [number, TradeCodes, TradeFields]> = [
    [
      1,
      YP_CC,
      {
        time: at("10:00:00"),
        code: StockCode.make("BBCA"),
        price: 8_000,
        lots: 2,
        board: "RG",
        side: "buy",
      },
    ],
    [
      2,
      PD_KZ,
      {
        time: at("10:00:30"),
        code: StockCode.make("BBCA"),
        price: 8_025,
        lots: 1,
        board: "RG",
        side: "sell",
      },
    ],
    [
      3,
      YP_CC,
      {
        time: at("10:01:00"),
        code: StockCode.make("TLKM"),
        price: 3_500,
        lots: 5,
        board: "RG",
        side: "buy",
      },
    ],
  ]
  const historyDay = (sql = memorySql()) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(wib("19:00:00").epochMilliseconds)
      return yield* tradingDay({ sql, date: HISTORY })
    })
  type HistoryDay = Effect.Success<ReturnType<typeof historyDay>>
  const answerText = Effect.fnUntraced(function* (
    day: HistoryDay,
    resource: RecordedResource
  ) {
    const response = yield* day.day.recorded(resource).pipe(Effect.provide(env))
    return {
      status: response.status,
      text: yield* Effect.promise(() => response.text()),
    }
  })

  it.effect(
    "takes a walk's fields as its tape, seals once complete and writes its index row",
    () =>
      Effect.gen(function* () {
        const day = yield* historyDay()
        yield* day.post("Stockbit", WALKED.slice(0, 2))
        yield* day.alarm
        assert.deepStrictEqual(day.alarms, [])
        assert.deepStrictEqual(day.indexed, [])

        yield* day.post("Stockbit", WALKED.slice(2), 3)
        assert.isTrue((yield* day.status).complete)
        assert.lengthOf(day.alarms, 1)
        yield* day.alarm
        assert.deepStrictEqual(day.indexed, [
          { day: HISTORY, trades: 3, gap: false },
        ])
        assert.isTrue((yield* day.status).complete)
      })
  )

  it.effect("answers a walked and sealed day's book events not recorded", () =>
    Effect.gen(function* () {
      const day = yield* historyDay()
      yield* day.post("Stockbit", WALKED, 3)
      yield* day.alarm
      assert.isTrue((yield* day.status).complete)
      const answer = yield* answerText(day, {
        _tag: "BookEvents",
        code: StockCode.make("TLKM"),
      })
      assert.isFalse(
        (yield* decodeRecordedBookEvents(answer.text)).recorded,
        "a walk records no book events"
      )
    })
  )

  it.effect(
    "answers no bubbles for a walk of today's date, walking or sealed",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(wib("19:00:00").epochMilliseconds)
        const day = yield* tradingDay()
        yield* day.post("Stockbit", [[1, YP_CC]])
        const walking = yield* answerText(day, { _tag: "Bubbles" })
        assert.strictEqual(walking.status, 404)

        yield* day.post("Stockbit", [[2, PD_KZ]], 2)
        yield* day.alarm
        assert.lengthOf(day.indexed, 1)
        const sealed = yield* answerText(day, { _tag: "Bubbles" })
        assert.strictEqual(sealed.status, 404)
      })
  )

  it.effect(
    "replays as a recorded day: its trades, candles and broker codes, and no order book",
    () =>
      Effect.gen(function* () {
        const day = yield* historyDay()
        yield* day.post("Stockbit", WALKED, 3)
        yield* day.alarm

        const tape = yield* answerText(day, {
          _tag: "Tape",
          at: at("17:00:00"),
        })
        assert.deepStrictEqual(
          (yield* decodeRecordedTape(tape.text)).trades,
          WALKED.map(([number, , fields]) => ({
            tradeNumber: TradeNumber.make(String(number)),
            ...fields,
            feeds: ["walk" as const],
          }))
        )
        const candles = yield* answerText(day, {
          _tag: "Candles",
          code: StockCode.make("BBCA"),
        })
        const answer = yield* decodeRecordedCandles(candles.text)
        assert.deepStrictEqual(answer.candles, [
          {
            code: StockCode.make("BBCA"),
            minute: at("10:00:00"),
            open: 8_000,
            high: 8_025,
            low: 8_000,
            close: 8_025,
            volume: 3,
            value: 8_000 * 200 + 8_025 * 100,
            buyValue: 8_000 * 200,
            sellValue: 8_025 * 100,
            frequency: 2,
          },
        ])
        assert.lengthOf(answer.footprints ?? [], 1)
        const brokerCodes = yield* answerText(day, {
          _tag: "BrokerCodes",
          at: at("17:00:00"),
        })
        assert.deepStrictEqual(
          yield* decodeRecordedBrokerCodes(brokerCodes.text),
          {
            codes: WALKED.map(
              ([number, each]) =>
                [TradeNumber.make(String(number)), each] as const
            ),
            complete: true,
          }
        )
        const book = yield* answerText(day, {
          _tag: "Book",
          code: StockCode.make("BBCA"),
          minute: at("10:00:00"),
        })
        assert.strictEqual(book.status, 404)
      })
  )

  it.effect(
    "settles an auction match's side as a relayed trade's, and keeps the walk's side on a day past the baked schedule",
    () =>
      Effect.gen(function* () {
        const sideOf = Effect.fnUntraced(function* (date: WibDate) {
          const day = yield* tradingDay({ date })
          const match: TradeFields = {
            ...WALKED[0]![2],
            time: wib("08:58:00", date),
          }
          yield* day.post("Stockbit", [[1, YP_CC, match]], 1)
          yield* day.alarm
          assert.lengthOf(day.indexed, 1)
          const tape = yield* answerText(day, {
            _tag: "Tape",
            at: wib("17:00:00", date),
          })
          return (yield* decodeRecordedTape(tape.text)).trades.map(
            (trade) => trade.side
          )
        })
        yield* TestClock.setTime(wib("19:00:00").epochMilliseconds)
        assert.deepStrictEqual(yield* sideOf(HISTORY), ["none"])
        assert.deepStrictEqual(yield* sideOf(WibDate.make("2024-10-01")), [
          "buy",
        ])
      })
  )

  it.effect(
    "lists a codes-only day's trades as missing their fields until a walk fills them",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const stored = yield* historyDay(sql)
        yield* stored.post(
          "Stockbit",
          WALKED.map(([number, each]) => [number, each, null] as const),
          3
        )
        const codesOnly = yield* stored.status
        assert.isFalse(codesOnly.complete)
        assert.strictEqual(codesOnly.missingCount, 3)

        const day = yield* historyDay(sql)
        assert.deepStrictEqual(day.alarms, [])
        yield* day.post("Stockbit", WALKED)
        assert.lengthOf(day.alarms, 1)
        yield* day.alarm
        assert.lengthOf(day.indexed, 1)
      })
  )

  it.effect(
    "stored with walk rows and no tape, sealed or not, lists its trades as missing until a walk's rows become its tape, then seals",
    () =>
      Effect.gen(function* () {
        for (const sealedEmpty of [true, false]) {
          // What the base revision stored: codes, every trade's fields in
          // walk_trades, an empty tape, and an empty seal at the walk.
          const sql = memorySql()
          const stored = yield* historyDay(sql)
          yield* stored.post(
            "Stockbit",
            WALKED.map(([number, each]) => [number, each, null] as const),
            3
          )
          for (const [number, , fields] of WALKED)
            sql.exec(
              "INSERT INTO walk_trades VALUES (?, ?, ?, ?, ?)",
              number,
              fields.code,
              fields.price,
              fields.lots,
              fields.board
            )
          if (sealedEmpty)
            sql.exec(
              "INSERT INTO facts VALUES ('sealed', '2026-10-01T10:00:00.000Z')"
            )

          const day = yield* historyDay(sql)
          const legacy = yield* day.status
          assert.isFalse(legacy.complete)
          assert.strictEqual(legacy.missingCount, 3)
          yield* day.alarm
          assert.deepStrictEqual(day.indexed, [])

          yield* day.post("Stockbit", WALKED)
          assert.isTrue((yield* day.status).complete)
          yield* day.alarm
          assert.deepStrictEqual(day.indexed, [
            { day: HISTORY, trades: 3, gap: false },
          ])
        }
      })
  )

  it.effect(
    "restarted before it completes, seals only once complete, and restarted complete, seals",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const first = yield* historyDay(sql)
        yield* first.post("Stockbit", WALKED.slice(0, 2), 3)
        const restarted = yield* historyDay(sql)
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.alarms, [])
        assert.deepStrictEqual(restarted.indexed, [])

        yield* restarted.post("Stockbit", WALKED.slice(2))
        // Evicted before its alarm rang: the next start arms the seal.
        const again = yield* historyDay(sql)
        assert.lengthOf(again.alarms, 1)
        yield* again.alarm
        assert.lengthOf(again.indexed, 1)
      })
  )

  it.effect(
    "a day the relay missed, sealed empty, takes the walk's tape and seals again",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(wib("12:00:00").epochMilliseconds)
        const day = yield* tradingDay()
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* day.alarm
        assert.deepStrictEqual(day.indexed, [])

        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        yield* day.post(
          "Stockbit",
          [
            [1, YP_CC],
            [2, PD_KZ],
          ],
          2
        )
        yield* day.alarm
        assert.deepStrictEqual(day.indexed, [
          { day: DAY, trades: 2, gap: false },
        ])
      })
  )

  it.effect(
    "a day the relay missed, its first walk batch in before its 17:00 alarm rang, seals and is listed only once complete",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(wib("12:00:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        yield* TestClock.setTime(wib("17:05:00").epochMilliseconds)
        yield* day.post("Stockbit", [[1, YP_CC]], 3)
        yield* day.alarm
        assert.deepStrictEqual(day.indexed, [])
        assert.isFalse((yield* day.status).complete)

        const restarted = yield* tradingDay({ sql })
        assert.deepStrictEqual(restarted.alarms, [])
        yield* restarted.post("Stockbit", [[2, PD_KZ]])
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.indexed, [])

        yield* restarted.post("Stockbit", [[3, YP_CC]])
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.indexed, [
          { day: DAY, trades: 3, gap: false },
        ])
        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        yield* restarted.alarm
        assert.lengthOf(restarted.indexed, 1)
      })
  )

  it.effect(
    "a day the relay missed, walked complete before 17:00, seals and is listed at 17:00 with nothing to fetch again",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(wib("12:00:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        yield* TestClock.setTime(wib("16:40:00").epochMilliseconds)
        yield* day.post(
          "Stockbit",
          [
            [1, YP_CC],
            [2, PD_KZ],
            [3, YP_CC],
          ],
          3
        )
        assert.isTrue((yield* day.status).complete)

        const restarted = yield* tradingDay({ sql })
        assert.isTrue((yield* restarted.status).complete)
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.indexed, [
          { day: DAY, trades: 3, gap: false },
        ])
        assert.isTrue((yield* restarted.status).complete)
      })
  )

  it.effect(
    "a day walked before the relay's first trade keeps the walk's tape, restarted or not",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const tapeNumbers = Effect.fnUntraced(function* (
          day: Effect.Success<ReturnType<typeof tradingDay>>
        ) {
          const response = yield* day.day
            .recorded({
              _tag: "Tape",
              at: wib("17:00:00"),
            })
            .pipe(Effect.provide(env))
          const text = yield* Effect.promise(() => response.text())
          return (yield* decodeRecordedTape(text)).trades.map(
            (trade) => `${trade.tradeNumber} ${trade.feeds.join()}`
          )
        })
        yield* TestClock.setTime(wib("16:40:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        yield* day.post("Stockbit", [
          [1, YP_CC],
          [2, PD_KZ],
        ])
        const socket = yield* day.relay
        yield* day.ajaibTrades(socket, [3], "16:41:00")
        yield* TestClock.adjust("70 seconds")
        const walked = ["1 walk", "2 walk"]
        assert.deepStrictEqual(yield* tapeNumbers(day), walked)

        const restarted = yield* tradingDay({ sql })
        const again = yield* restarted.relay
        yield* restarted.ajaibTrades(again, [3], "16:43:00")
        yield* TestClock.adjust("70 seconds")
        assert.deepStrictEqual(yield* tapeNumbers(restarted), walked)
      })
  )

  it.effect(
    "a day the relay missed answers uncached past 17:00 until a walk makes it a recorded day",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        const tapeCache = Effect.fnUntraced(function* (
          day: Effect.Success<ReturnType<typeof tradingDay>>
        ) {
          const response = yield* day.day
            .recorded({
              _tag: "Tape",
              at: wib("17:00:00"),
            })
            .pipe(Effect.provide(env))
          return response.headers.get("Cache-Control")
        })
        yield* TestClock.setTime(wib("12:00:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* day.alarm
        assert.strictEqual(yield* tapeCache(day), "no-store")
        yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
        const restarted = yield* tradingDay({ sql })
        yield* restarted.alarm
        assert.strictEqual(yield* tapeCache(restarted), "no-store")

        yield* restarted.post(
          "Stockbit",
          [
            [1, YP_CC],
            [2, PD_KZ],
          ],
          2
        )
        yield* restarted.alarm
        assert.lengthOf(restarted.indexed, 1)
        assert.strictEqual(yield* tapeCache(restarted), "private, max-age=60")
      })
  )

  it.effect(
    "a day whose relay trade came first keeps the relay's tape, its walk rows held, restarted or not",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(wib("10:00:00").epochMilliseconds)
        const recording = yield* tradingDay({ sql })
        const socket = yield* recording.relay
        yield* recording.ajaibTrades(socket, [1], "10:00:00")
        yield* TestClock.adjust("70 seconds")

        const restarted = yield* tradingDay({ sql })
        yield* restarted.post(
          "Stockbit",
          [
            [1, YP_CC],
            [2, PD_KZ],
          ],
          2
        )
        assert.isTrue((yield* restarted.status).complete)
        const again = yield* tradingDay({ sql })
        assert.isTrue((yield* again.status).complete)
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        yield* again.alarm
        assert.deepStrictEqual(
          again.indexed.map((row) => row.trades),
          [1]
        )
      })
  )

  it.effect(
    "a day the relay missed takes no relay trade from 17:00, restarted or not, and a walk still takes it",
    () =>
      Effect.gen(function* () {
        const sql = memorySql()
        yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
        const day = yield* tradingDay({ sql })
        const socket = yield* day.relay
        yield* day.ajaibTrades(socket, [1], "15:00:00")
        yield* TestClock.adjust("70 seconds")
        const restarted = yield* tradingDay({ sql })
        const again = yield* restarted.relay
        yield* restarted.ajaibTrades(again, [1], "15:00:00")
        yield* TestClock.adjust("70 seconds")
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.indexed, [])
        assert.deepStrictEqual(yield* restarted.missing, [])

        yield* restarted.post("Stockbit", [[1, YP_CC]], 1)
        yield* restarted.alarm
        assert.deepStrictEqual(restarted.indexed, [
          { day: DAY, trades: 1, gap: false },
        ])
      })
  )

  it.effect("a past day with a tape still arms its seal", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
      const sql = memorySql()
      const recording = yield* tradingDay({ sql })
      const socket = yield* recording.relay
      yield* recording.ajaibTrades(socket, [1], "15:00:00")
      yield* recording.day.ingestClosed(socket)

      yield* TestClock.adjust("1 day")
      const restarted = yield* tradingDay({ sql })
      assert.lengthOf(restarted.alarms, 1)
    })
  )
})

// Spec apinrdw/kumora#554, "Dropping `broker_trades`" (ticket
// apinrdw/kumora#561).
describe("a day recorded with the broker trades index", () => {
  const tables = (sql: Sql) =>
    sql
      .exec("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .map((row) => String(row.name))

  // Today's day of 30 Ajaib trades and their codes, sealed at 17:00, then
  // its database as a release before #561 left it: the index of every trade
  // side, its rebuild's fact and a pending rebuild wake.
  const recordedWithIndex = Effect.gen(function* () {
    yield* TestClock.setTime(wib("15:00:00").epochMilliseconds)
    const sql = memorySql()
    const recording = yield* tradingDay({ sql })
    const socket = yield* recording.relay
    yield* recording.ajaibTrades(socket, numbers(1, 30), "15:00:00")
    yield* recording.day.ingestClosed(socket)
    yield* TestClock.setTime(wib("17:00:00").epochMilliseconds)
    yield* recording.alarm
    assert.lengthOf(recording.indexed, 1)
    yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
    yield* recording.post(
      "Ajaib",
      numbers(1, 30).map((number) => [number, YP_CC] as const)
    )
    sql.exec(
      `CREATE TABLE broker_trades (
        broker TEXT NOT NULL,
        investor_type TEXT NOT NULL,
        side TEXT NOT NULL,
        number INTEGER NOT NULL,
        PRIMARY KEY (broker, investor_type, side, number)
      ) WITHOUT ROWID`
    )
    for (const number of numbers(1, 30)) {
      sql.exec("INSERT INTO broker_trades VALUES ('YP', 'D', 'buy', ?)", number)
      sql.exec(
        "INSERT INTO broker_trades VALUES ('CC', 'F', 'sell', ?)",
        number
      )
    }
    sql.exec("INSERT INTO facts VALUES ('broker-trades', 'built')")
    sql.exec(
      "INSERT INTO facts VALUES ('index-wake', ?)",
      String(wib("17:30:00").epochMilliseconds)
    )
    return { sql, recording }
  })

  // Every broker codes and sweep brokers view of the day, as the object
  // answers it.
  const views = Effect.fnUntraced(function* (
    day: Effect.Success<ReturnType<typeof tradingDay>>
  ) {
    const resources: ReadonlyArray<RecordedResource> = [
      { _tag: "BrokerCodes", at: wib("17:00:00") },
      { _tag: "SweepBrokers", code: StockCode.make("BBCA") },
    ]
    const recordedAnswers = yield* Effect.forEach(resources, (resource) =>
      Effect.gen(function* () {
        const response = yield* day.day
          .recorded(resource)
          .pipe(Effect.provide(env))
        return {
          status: response.status,
          headers: [...response.headers.entries()],
          body: yield* Effect.promise(() => response.text()),
        }
      })
    )
    return {
      recordedAnswers,
      status: yield* day.statusText,
      held: yield* Effect.forEach(numbers(1, 31), day.held),
    }
  })

  it.effect(
    "drops the index and its facts at start, and answers every broker codes and sweep brokers view as before",
    () =>
      Effect.gen(function* () {
        const { sql, recording } = yield* recordedWithIndex
        const before = yield* views(recording)

        const day = yield* tradingDay({ sql })
        assert.notInclude(tables(sql), "broker_trades")
        assert.deepStrictEqual(
          sql.exec(
            "SELECT key FROM facts WHERE key IN ('broker-trades', 'index-wake')"
          ),
          []
        )
        assert.deepStrictEqual(day.alarms, [])
        assert.deepStrictEqual(yield* views(day), before)

        yield* day.post("Ajaib", [[1, PD_KZ]])
        assert.deepStrictEqual(
          Option.map(yield* day.held(1), (kept) => kept.codes),
          Option.some(PD_KZ)
        )
      })
  )

  it.effect("a new day never makes the index", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(wib("17:30:00").epochMilliseconds)
      const sql = memorySql()
      const day = yield* tradingDay({ sql })
      yield* day.post("Ajaib", [[1, YP_CC]])
      assert.notInclude(tables(sql), "broker_trades")
    })
  )
})
