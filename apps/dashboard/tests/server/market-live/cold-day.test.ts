// A cold day (spec apinrdw/kumora#556): a sealed trading day moved to a
// recorded days bucket in memory, marked cold in a real day index, and read
// back through the Worker's recorded day route, gated by the handler seam's
// real Better Auth.
import { gunzipSync, gzipSync } from "node:zlib"

import { assert, describe, it } from "@effect/vitest"
import {
  WibDate,
  decodeDayStrip,
  decodeOrderQueueAnswer,
  recordedDayPath,
  recordedDayRequest,
  StockCode,
  ViewerProtocolVersion,
  type RecordedResource,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { DateTime, Effect, Layer, Option } from "effect"
import { TestClock } from "effect/testing"

import { makeDayIndex } from "@/server/market-live/day-index"
import {
  PAGES_PER_SNAPSHOT,
  SNAPSHOTS_PER_LEVEL,
} from "@/server/market-live/order-queue-snapshots"
import { makeColdDays, recordedDayRoute } from "@/server/market-live/days"
import { backfillDayVolumes } from "@/server/market-live/day-volumes-backfill"

import { cookiesFrom, linkIn, seam, send, signUp } from "../auth/seam.ts"
import { stockbitBook, stockbitTrade, tradingDay } from "./day-harness"
import { memoryDayBucket } from "./memory-day-bucket"
import { asMoved } from "./moved-answer"
import { pushJudged } from "./order-flow-push"
import { memorySql } from "./sql"

const DAY = WibDate.make("2026-11-09")
// The folder of the day's answers: protocol 7's, the format they still keep.
const ANSWERS = "days/2026-11-09/v7"
const SEALED = "private, max-age=31536000, immutable"
const VOLUMES = "days/2026-11-09/day-volumes.json"
const CODES: RecordedResource = { _tag: "Codes" }
const GAPS: RecordedResource = { _tag: "Gaps" }
// Each code's views the move stores one object for, by its key's folder.
const PER_CODE = [
  ["candles", "Candles"],
  ["sweeps", "Sweeps"],
  ["sweep-brokers", "SweepBrokers"],
  ["heatmap", "Heatmap"],
] as const
const TAPE: RecordedResource = {
  _tag: "Tape",
  at: DateTime.makeUnsafe("2026-11-09T17:00:00+07:00"),
}

const UNTR_CANDLES: RecordedResource = {
  _tag: "Candles",
  code: StockCode.make("UNTR"),
}

const wib = (time: string) => DateTime.makeUnsafe(`2026-11-09T${time}+07:00`)
const at = (time: string) =>
  TestClock.setTime(DateTime.toEpochMillis(wib(time)))
const book = (code: string, minute: string): RecordedResource => ({
  _tag: "Book",
  code: StockCode.make(code),
  minute: wib(minute),
})

type Day = Effect.Success<ReturnType<typeof tradingDay>>

// Stockbit's Order queue page of UNTR at 23,300: one open buy per order
// number given, first in line first. After the close (`brokers`) the market
// is closed and each order names its broker.
const queuePage = (
  numbers: ReadonlyArray<string>,
  brokers?: ReadonlyArray<string>,
  hasNextPage = false
) =>
  JSON.stringify({
    data: {
      orders: numbers.map((number, k) => ({
        exchange_order_number: { full: number, formatted: number.slice(-3) },
        time: "2026-11-09T09:00:01Z",
        action_type: "ACTION_TYPE_BUY",
        price: 23_300,
        status: "ORDER_STATUS_OPEN",
        open: 10 * (k + 1),
        lot: 10 * (k + 1),
        board_type: "BOARD_TYPE_REGULAR",
        queue_number: k + 1,
        broker_code: brokers?.[k] ?? "",
      })),
      pagination: { has_next_page: hasNextPage },
      is_open_market: brokers === undefined,
    },
  })

const orderQueueAt = (
  code: string,
  price: number,
  time: string
): RecordedResource => ({
  _tag: "OrderQueue",
  code: StockCode.make(code),
  price,
  at: wib(time),
})

const textOf = (response: Response) => Effect.promise(() => response.text())

// A response's body, gunzipped when it was sent gzipped, as a browser
// reads it.
const bodyOf = Effect.fnUntraced(function* (response: Response) {
  const bytes = new Uint8Array(
    yield* Effect.promise(() => response.arrayBuffer())
  )
  return new TextDecoder().decode(
    response.headers.get("Content-Encoding") === "gzip"
      ? gunzipSync(bytes)
      : bytes
  )
})

const orderFlowEvents = (code: string): RecordedResource => ({
  _tag: "OrderFlowEvents",
  code: StockCode.make(code),
})

const bookEvents = (code: string): RecordedResource => ({
  _tag: "BookEvents",
  code: StockCode.make(code),
})

// UNTR's bids every 5 s from 09:10:00, ten 1,000-lot levels from 1000
// down, and at 09:10:31 a 6,000-lot wall at 990: the level ledger finds it
// appeared. Flushed past the minute.
const wallAppears = Effect.fnUntraced(function* (day: Day) {
  for (const second of [0, 5, 10, 15, 20, 25, 30, 31]) {
    const time = `09:10:${String(second).padStart(2, "0")}.000`
    yield* at(time)
    yield* day.frames([
      stockbitBook({
        side: "BID",
        time,
        levels: Array.from({ length: 10 }, (_, k) => {
          const price = 1000 - 5 * k
          return second === 31 && price === 990
            ? ([price, 2, 6000] as const)
            : ([price, 10, 1000] as const)
        }),
      }),
      ...(second === 0
        ? [
            stockbitBook({
              side: "OFFER",
              time,
              levels: [
                [1005, 10, 900],
                [1010, 10, 900],
              ],
            }),
          ]
        : []),
    ])
    yield* TestClock.adjust("300 millis")
  }
  yield* at("09:11:06.000")
  yield* TestClock.adjust("1 second")
})

// A relay day with a code list naming UNTR and BBCA (none when not
// `listed`), a few UNTR trades and UNTR's book, which a viewer had it record
// (BBCA's isn't), sealed at 17:00 with its relay gaps, then whatever
// `record` adds before the seal, and its row in a day index. It moves to an
// R2 bucket in memory.
const sealedDay = Effect.fnUntraced(function* (
  record: (day: Day) => Effect.Effect<void, unknown> = () => Effect.void,
  listed = true
) {
  yield* at("09:01:10")
  const index = yield* makeDayIndex(memorySql())
  const days = memoryDayBucket()
  const sql = memorySql()
  const target = {
    bucket: Effect.succeed(days.bucket),
    markCold: index.markCold(DAY),
  }
  const day = yield* tradingDay(sql, [], undefined, target)
  if (listed)
    yield* day.codeList(
      JSON.stringify({
        results: [
          { code: "UNTR", name: "United Tractors" },
          { code: "BBCA", name: "Bank Central Asia" },
        ],
      })
    )
  yield* day.left(yield* day.viewer("UNTR"))
  yield* day.frames([
    stockbitBook({ side: "BID", levels: [[23_300, 3, 50]], time: "09:01:10" }),
    stockbitBook({
      side: "OFFER",
      levels: [[23_325, 2, 40]],
      time: "09:01:10",
    }),
  ])
  yield* TestClock.adjust("2 minutes")
  yield* day.trades([
    stockbitTrade({ number: 1, time: "09:00:10.100", price: 23300, lots: 3 }),
    stockbitTrade({ number: 2, time: "09:00:20.000", price: 23325, lots: 5 }),
  ])
  yield* record(day)
  yield* at("17:00:00")
  yield* day.alarm
  yield* index.record({ day: DAY, trades: 2, gap: true })
  return { day, index, days, sql, target }
})

type Sealed = Effect.Success<ReturnType<typeof sealedDay>>

// The alarm's runs while a move step is due now, at most `runs`; how many.
const alarms = Effect.fnUntraced(function* (day: Sealed["day"], runs = 50) {
  for (let run = 0; run < runs; run++) {
    if (yield* day.emptied) return run
    const due = day.alarms.at(-1)
    if (due === undefined || DateTime.isGreaterThan(due, yield* DateTime.now))
      return run
    yield* day.alarm
  }
  return runs
})

// The day moved to R2 (the harness's `movedToR2`): whether it emptied.
const moved = (sealed: Pick<Sealed, "day">) => sealed.day.movedToR2

const stripDays = (index: Sealed["index"]) =>
  Effect.flatMap(Effect.flatMap(index.strip, textOf), decodeDayStrip).pipe(
    Effect.map((strip) => strip.days)
  )

// The Worker's route over the day's object and the index, each behind a stub
// as the entry reaches them, and the bucket; `reached` lists the objects'
// paths. One isolate's cold days for every GET.
const worker = Effect.fnUntraced(function* (sealed: Sealed) {
  const { layer, mails } = seam()
  const reached: Array<string> = []
  const env = Layer.succeed(WorkerEnv)({
    TRADING_DAY: {
      getByName: () => ({
        fetch: (url: URL) => {
          reached.push(`day ${url.pathname}`)
          const resource = Option.getOrThrow(
            Effect.runSync(recordedDayRequest(url))
          ).resource
          return Effect.runPromise(sealed.day.recorded(resource))
        },
      }),
    },
    MARKET_LIVE_INDEX: {
      getByName: () => ({
        fetch: () => {
          reached.push("index")
          return Effect.runPromise(sealed.index.strip)
        },
      }),
    },
    DAYS_BUCKET: sealed.days.bucket,
  } as unknown as WorkerEnv["Service"])
  const layers = Layer.merge(layer, env)
  yield* signUp("ayu@example.com").pipe(Effect.provide(layer))
  const cookie = cookiesFrom(
    yield* send(linkIn(mails.at(-1))).pipe(Effect.provide(layer))
  )
  const coldDays = yield* makeColdDays
  const get = Effect.fnUntraced(function* (resource: RecordedResource) {
    const url = new URL(
      `https://kumora.test${yield* recordedDayPath(DAY, resource)}`
    )
    return yield* recordedDayRoute(
      new Request(url, { headers: { cookie } }),
      url,
      DAY,
      resource,
      coldDays
    ).pipe(Effect.provide(layers))
  })
  return { get, reached }
})

describe("a cold day", () => {
  it.effect(
    "answers Codes and Gaps from R2, the object's answers gzipped, cached for good",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        const before = yield* worker(sealed)
        const hot = {
          codes: yield* textOf(yield* before.get(CODES)),
          gaps: yield* textOf(yield* before.get(GAPS)),
          tape: yield* textOf(yield* before.get(TAPE)),
        }
        assert.include(hot.tape, '"tradeNumber":"2"')
        assert.include(hot.codes, "UNTR")
        assert.include(hot.gaps, '"gaps":[{')

        assert.isTrue(yield* moved(sealed))
        assert.isTrue((yield* stripDays(sealed.index))[0]?.cold)

        // A new isolate, so the strip is read again.
        const after = yield* worker(sealed)
        for (const [resource, body] of [
          [CODES, hot.codes],
          [GAPS, hot.gaps],
        ] as const) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(response.headers.get("Content-Encoding"), "gzip")
          const stored = new Uint8Array(
            yield* Effect.promise(() => response.arrayBuffer())
          )
          assert.strictEqual(new TextDecoder().decode(gunzipSync(stored)), body)
        }
        // The tape comes from its blocks, not the object.
        const tape = yield* after.get(TAPE)
        assert.strictEqual(tape.headers.get("Cache-Control"), SEALED)
        assert.strictEqual(yield* textOf(tape), hot.tape)
        assert.deepStrictEqual(after.reached, ["index"])

        // An isolate that still counts the day hot reaches its emptied
        // object, which answers from R2 too.
        const stale = yield* sealed.day.recorded(TAPE)
        assert.strictEqual(stale.headers.get("Cache-Control"), SEALED)
        assert.strictEqual(yield* textOf(stale), hot.tape)
        const codes = yield* sealed.day.recorded(CODES)
        assert.strictEqual(codes.headers.get("Content-Encoding"), "gzip")
      })
  )

  it.effect(
    "answers each listed code's Candles, Sweeps, SweepBrokers and Heatmap from one R2 read, the object's answers gzipped, cached for good",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        const resources = ["UNTR", "BBCA"].flatMap((code) =>
          PER_CODE.map(
            ([folder, _tag]) =>
              [
                `${ANSWERS}/${folder}/${code}.json.gz`,
                { _tag, code: StockCode.make(code) },
              ] as const
          )
        )
        const before = yield* worker(sealed)
        const hot = new Map<string, string>()
        for (const [key, resource] of resources)
          hot.set(key, yield* textOf(yield* before.get(resource)))
        assert.include(
          hot.get(`${ANSWERS}/candles/UNTR.json.gz`),
          '"close":23325'
        )
        assert.include(
          hot.get(`${ANSWERS}/heatmap/BBCA.json.gz`),
          '"notRecorded":true'
        )
        assert.notInclude(
          hot.get(`${ANSWERS}/heatmap/UNTR.json.gz`),
          "notRecorded"
        )

        yield* moved(sealed)
        const after = yield* worker(sealed)
        for (const [key, resource] of resources) {
          sealed.days.reads.length = 0
          const response = yield* after.get(resource)
          assert.deepStrictEqual(sealed.days.reads, [key])
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(response.headers.get("Content-Encoding"), "gzip")
          const stored = new Uint8Array(
            yield* Effect.promise(() => response.arrayBuffer())
          )
          assert.strictEqual(
            new TextDecoder().decode(gunzipSync(stored)),
            asMoved(hot.get(key))
          )
        }
        assert.deepStrictEqual(after.reached, ["index"])
      })
  )

  it.effect(
    "with no code list, answers each traded code's views from R2, and Codes and an untraded code's views not recorded",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay(undefined, false)
        const traded = PER_CODE.map(
          ([, _tag]) =>
            ({ _tag, code: StockCode.make("UNTR") }) as RecordedResource
        )
        const before = yield* worker(sealed)
        const hot = []
        for (const resource of traded)
          hot.push(yield* textOf(yield* before.get(resource)))
        assert.include(hot[0], '"close":23325')
        assert.strictEqual((yield* before.get(CODES)).status, 404)

        assert.isTrue(yield* moved(sealed))
        const after = yield* worker(sealed)
        for (const [index, resource] of traded.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Content-Encoding"), "gzip")
          const stored = new Uint8Array(
            yield* Effect.promise(() => response.arrayBuffer())
          )
          assert.strictEqual(
            new TextDecoder().decode(gunzipSync(stored)),
            asMoved(hot[index])
          )
        }
        for (const resource of [
          CODES,
          { _tag: "Candles", code: StockCode.make("BBCA") } as const,
        ]) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 404)
          assert.strictEqual(response.headers.get("Cache-Control"), "no-store")
        }
        assert.deepStrictEqual(after.reached, ["index"])
      })
  )

  it.effect(
    "stores the final broker codes status and a manifest beside its answers",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        yield* moved(sealed)
        assert.deepStrictEqual(
          [...sealed.days.objects.keys()].sort(),
          [
            "days/2026-11-09/day-values.json",
            "days/2026-11-09/day-volumes.json",
            "days/2026-11-09/manifest.json",
            "days/2026-11-09/status.json",
            `${ANSWERS}/book-events.json`,
            `${ANSWERS}/order-flow-events.json`,
            `${ANSWERS}/book/UNTR.bin`,
            ...["BBCA", "IHSG", "NG.IHSG", "TN.IHSG", "UNTR"].flatMap((code) =>
              PER_CODE.map(([folder]) => `${ANSWERS}/${folder}/${code}.json.gz`)
            ),
            `${ANSWERS}/codes.json.gz`,
            `${ANSWERS}/gaps.json.gz`,
            `${ANSWERS}/tape/1.bin`,
            `${ANSWERS}/tape/index.json`,
          ].sort()
        )
        assert.deepStrictEqual(
          JSON.parse(sealed.days.text("days/2026-11-09/manifest.json")!),
          { viewerProtocol: ViewerProtocolVersion }
        )
        const status = JSON.parse(
          sealed.days.text("days/2026-11-09/status.json")!
        )
        assert.strictEqual(status.day, DAY)
        assert.strictEqual(status.complete, false)
      })
  )

  it.effect(
    "is never marked cold without its manifest, and stays served by its object until a retry a minute later lands it",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        sealed.days.refused.add("days/2026-11-09/manifest.json")
        assert.isFalse(yield* moved(sealed))
        assert.isUndefined((yield* stripDays(sealed.index))[0]?.cold)

        const hot = yield* worker(sealed)
        const codes = yield* hot.get(CODES)
        assert.isNull(codes.headers.get("Content-Encoding"))
        assert.deepStrictEqual(hot.reached, [
          "index",
          "day /market-live/days/2026-11-09/codes",
        ])

        sealed.days.refused.clear()
        yield* TestClock.adjust("1 minute")
        yield* alarms(sealed.day)
        assert.isTrue(yield* sealed.day.emptied)
        assert.isTrue((yield* stripDays(sealed.index))[0]?.cold)
      })
  )

  it.effect(
    "moves a day with no code list whole when its object restarts after each step, served hot by its object until the index marks it cold",
    () =>
      Effect.gen(function* () {
        const whole = yield* sealedDay(undefined, false)
        yield* moved(whole)
        const sealed = yield* sealedDay(undefined, false)
        const before = yield* worker(sealed)
        const hot = yield* textOf(yield* before.get(UNTR_CANDLES))
        yield* TestClock.setTime(
          DateTime.toEpochMillis(
            DateTime.makeUnsafe("2026-11-24T00:00:00+07:00")
          )
        )
        assert.isTrue(yield* sealed.day.move)
        let day = sealed.day
        let steps = 0
        while (!(yield* day.emptied)) {
          assert.isUndefined((yield* stripDays(sealed.index))[0]?.cold)
          const served = yield* worker({ ...sealed, day })
          assert.strictEqual(
            yield* textOf(yield* served.get(UNTR_CANDLES)),
            hot
          )
          assert.deepStrictEqual(served.reached, [
            "index",
            "day /market-live/days/2026-11-09/candles/UNTR",
          ])
          yield* day.evicted
          day = yield* tradingDay(sealed.sql, [], undefined, sealed.target)
          assert.strictEqual(yield* alarms(day, 1), 1)
          steps++
        }
        // Its answers, its tape, its books, then its status and manifest.
        assert.strictEqual(steps, 4)
        assert.isTrue((yield* stripDays(sealed.index))[0]?.cold)
        assert.deepStrictEqual(
          [...sealed.days.objects.keys()].sort(),
          [...whole.days.objects.keys()].sort()
        )
        for (const [key, bytes] of whole.days.objects)
          assert.deepStrictEqual(sealed.days.objects.get(key), bytes, key)
      })
  )

  it.effect(
    "answers Book from R2 as its object did, the chunk before a minute with none, and not recorded for a code with no book",
    () =>
      Effect.gen(function* () {
        // UNTR's book, recorded from 09:01:10, viewed again from 09:04 and
        // sent at 09:04 and 09:07.
        const sealed = yield* sealedDay(
          Effect.fnUntraced(function* (day) {
            yield* at("09:04:00")
            yield* day.left(yield* day.viewer("UNTR"))
            for (const [time, bid] of [
              ["09:04:03", 60],
              ["09:07:03", 90],
            ] as const) {
              yield* at(time)
              yield* day.frames([
                stockbitBook({ side: "BID", levels: [[23_300, 3, bid]], time }),
                stockbitBook({
                  side: "OFFER",
                  levels: [[23_325, 2, 40]],
                  time,
                }),
              ])
            }
          })
        )
        const minutes = [
          book("UNTR", "09:04:00"),
          book("UNTR", "09:05:00"),
          book("UNTR", "09:07:30"),
          book("UNTR", "15:00:00"),
        ]
        const notRecorded = [book("UNTR", "09:00:00"), book("BBCA", "09:05:00")]
        const before = yield* worker(sealed)
        const hot = []
        for (const resource of minutes)
          hot.push(yield* textOf(yield* before.get(resource)))
        // 09:05 has no frame: the 09:04 chunk is in force.
        assert.strictEqual(hot[1], hot[0])
        assert.notStrictEqual(hot[2], hot[0])
        assert.strictEqual(hot[3], hot[2])
        for (const resource of notRecorded)
          assert.strictEqual((yield* before.get(resource)).status, 404)

        yield* moved(sealed)
        const after = yield* worker(sealed)
        for (const [index, resource] of minutes.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(response.headers.get("Content-Encoding"), "gzip")
          const stored = new Uint8Array(
            yield* Effect.promise(() => response.arrayBuffer())
          )
          assert.strictEqual(
            new TextDecoder().decode(gunzipSync(stored)),
            hot[index]
          )
        }
        for (const resource of notRecorded) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 404)
          assert.deepStrictEqual(yield* Effect.promise(() => response.json()), {
            error: "NotFound",
            message: "Not recorded",
          })
        }
        assert.deepStrictEqual(after.reached, ["index"])
      })
  )

  it.effect(
    "answers each code's BookEvents from R2 as its object did: a code's events, and none for a code without",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay(wallAppears)
        const resources = ["UNTR", "BBCA", "ASII"].map(bookEvents)
        const before = yield* worker(sealed)
        const hot = []
        for (const resource of resources)
          hot.push(yield* textOf(yield* before.get(resource)))
        assert.include(hot[0], '"kind":"appeared"')
        assert.deepStrictEqual(JSON.parse(hot[1]!), {
          code: "BBCA",
          recorded: true,
          events: [],
        })

        assert.isTrue(yield* moved(sealed))
        // A code's events are stored; a code with none is not.
        assert.isTrue(
          sealed.days.objects.has(`${ANSWERS}/book-events/UNTR.json.gz`)
        )
        assert.isFalse(
          sealed.days.objects.has(`${ANSWERS}/book-events/BBCA.json.gz`)
        )
        const after = yield* worker(sealed)
        for (const [index, resource] of resources.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(yield* bodyOf(response), hot[index])
        }
        assert.deepStrictEqual(after.reached, ["index"])
        // The emptied object answers the same.
        const stale = yield* sealed.day.recorded(resources[1]!)
        assert.strictEqual(yield* bodyOf(stale), hot[1])
      })
  )

  it.effect(
    "answers each code's OrderFlowEvents from R2 as its object did, under the answers' folder",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay((day) => pushJudged(day, "ASII"))
        const resources = ["ASII", "UNTR"].map(orderFlowEvents)
        const before = yield* worker(sealed)
        const hot = []
        for (const resource of resources)
          hot.push(yield* textOf(yield* before.get(resource)))
        assert.include(hot[0], '"kind":"exhaustion"')
        assert.deepStrictEqual(JSON.parse(hot[1]!), {
          code: "UNTR",
          recorded: true,
          events: [],
        })

        assert.isTrue(yield* moved(sealed))
        assert.isTrue(
          sealed.days.objects.has(`${ANSWERS}/order-flow-events/ASII.json.gz`)
        )
        assert.isFalse(
          sealed.days.objects.has(`${ANSWERS}/order-flow-events/UNTR.json.gz`)
        )
        const after = yield* worker(sealed)
        for (const [index, resource] of resources.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(yield* bodyOf(response), hot[index])
        }
        assert.deepStrictEqual(after.reached, ["index"])
      })
  )

  it.effect(
    "answers OrderFlowEvents not recorded from R2 for a day recorded before them",
    () =>
      Effect.gen(function* () {
        const recorded = yield* sealedDay()
        yield* recorded.day.evicted
        recorded.sql.exec("DELETE FROM facts WHERE key = 'order-flow-events'")
        yield* TestClock.setTime(Date.parse("2026-11-10T10:00:00+07:00"))
        const sealed = {
          ...recorded,
          day: yield* tradingDay(recorded.sql, [], undefined, recorded.target),
        }
        const resource = orderFlowEvents("UNTR")
        const answer = {
          code: "UNTR",
          recorded: false,
          events: [],
        }
        const before = yield* worker(sealed)
        assert.deepStrictEqual(
          JSON.parse(yield* textOf(yield* before.get(resource))),
          answer
        )
        assert.isTrue(yield* moved(sealed))
        const response = yield* (yield* worker(sealed)).get(resource)
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(JSON.parse(yield* bodyOf(response)), answer)
      })
  )

  // A day moved before order flow events stored neither a code's answer
  // nor the day's marker.
  it.effect(
    "answers OrderFlowEvents not recorded from R2 for a day moved before them",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        assert.isTrue(yield* moved(sealed))
        sealed.days.objects.delete(`${ANSWERS}/order-flow-events.json`)
        const response = yield* (yield* worker(sealed)).get(
          orderFlowEvents("UNTR")
        )
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(JSON.parse(yield* bodyOf(response)), {
          code: "UNTR",
          recorded: false,
          events: [],
        })
      })
  )

  it.effect(
    "answers BookEvents not recorded from R2 for a day recorded before book events",
    () =>
      Effect.gen(function* () {
        const recorded = yield* sealedDay()
        yield* recorded.day.evicted
        recorded.sql.exec("DELETE FROM facts WHERE key = 'book-events'")
        yield* TestClock.setTime(Date.parse("2026-11-10T10:00:00+07:00"))
        const sealed = {
          ...recorded,
          day: yield* tradingDay(recorded.sql, [], undefined, recorded.target),
        }
        const resources = ["UNTR", "BBCA"].map(bookEvents)
        const before = yield* worker(sealed)
        const hot = []
        for (const resource of resources)
          hot.push(yield* textOf(yield* before.get(resource)))
        assert.deepStrictEqual(JSON.parse(hot[0]!), {
          code: "UNTR",
          recorded: false,
          events: [],
        })

        assert.isTrue(yield* moved(sealed))
        const after = yield* worker(sealed)
        for (const [index, resource] of resources.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(yield* bodyOf(response), hot[index])
        }
        assert.deepStrictEqual(after.reached, ["index"])
      })
  )

  it.effect(
    "answers the next trading day's ask for its values from R2 as its object did",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        const hot = yield* sealed.day.dayValues
        const body = yield* textOf(hot)
        assert.include(body, '["UNTR",')

        assert.isTrue(yield* moved(sealed))
        const cold = yield* sealed.day.dayValues
        assert.strictEqual(cold.status, 200)
        assert.strictEqual(
          cold.headers.get("Content-Type"),
          hot.headers.get("Content-Type")
        )
        assert.strictEqual(yield* textOf(cold), body)
      })
  )

  it.effect(
    "answers the ask for its values 404 when it moved before its values were stored",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        assert.isTrue(yield* moved(sealed))
        sealed.days.objects.delete("days/2026-11-09/day-values.json")
        const cold = yield* sealed.day.dayValues
        assert.strictEqual(cold.status, 404)
      })
  )

  it.effect(
    "answers a later day's ask for its lots by minute from R2 as its object did, 404 when moved before they were stored",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        const hot = yield* sealed.day.dayVolumes
        const body = yield* textOf(hot)
        assert.include(body, '["UNTR",')

        assert.isTrue(yield* moved(sealed))
        const cold = yield* sealed.day.dayVolumes
        assert.strictEqual(cold.status, 200)
        assert.strictEqual(
          cold.headers.get("Content-Type"),
          hot.headers.get("Content-Type")
        )
        assert.strictEqual(yield* textOf(cold), body)
        sealed.days.objects.delete("days/2026-11-09/day-volumes.json")
        assert.strictEqual((yield* sealed.day.dayVolumes).status, 404)
      })
  )

  it.effect(
    "answers each recorded Order queue at a replay time as its object did, and Not recorded for a level nobody fetched",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay(
          Effect.fnUntraced(function* (day) {
            yield* at("09:05:00")
            // A row whose order number doesn't read is left out, and
            // counted.
            yield* day.orderQueue(
              "UNTR",
              23_300,
              queuePage(["20261109000101", "not a number!", "20261109000102"])
            )
            yield* at("16:30:00")
            yield* day.orderQueue(
              "UNTR",
              23_300,
              queuePage(["20261109000102"], ["YP"])
            )
          })
        )
        const asked = [
          orderQueueAt("UNTR", 23_300, "09:04:59"),
          orderQueueAt("UNTR", 23_300, "09:05:00"),
          orderQueueAt("UNTR", 23_300, "12:00:00"),
          orderQueueAt("UNTR", 23_300, "17:00:00"),
          orderQueueAt("UNTR", 23_325, "12:00:00"),
          orderQueueAt("BBCA", 9_000, "12:00:00"),
        ]
        const before = yield* worker(sealed)
        const hot: Array<string> = []
        for (const resource of asked) {
          const response = yield* before.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          hot.push(yield* textOf(response))
        }
        const answers = yield* Effect.forEach(hot, (text) =>
          decodeOrderQueueAnswer(text)
        )
        assert.deepStrictEqual(
          answers.map((answer) => answer._tag),
          [
            "NotRecorded",
            "Recorded",
            "Recorded",
            "Recorded",
            "NotRecorded",
            "NotRecorded",
          ]
        )
        assert.isTrue(
          answers[2]?._tag === "Recorded" && answers[2].unread === 1
        )
        const closed = answers[3]
        assert.isTrue(
          closed?._tag === "Recorded" &&
            !closed.marketOpen &&
            closed.orders[0]?.broker === "YP"
        )
        assert.include(hot[2], '"until":')

        assert.isTrue(yield* moved(sealed))
        const after = yield* worker(sealed)
        for (const [k, resource] of asked.entries()) {
          const response = yield* after.get(resource)
          assert.strictEqual(response.status, 200)
          assert.strictEqual(response.headers.get("Cache-Control"), SEALED)
          assert.strictEqual(yield* bodyOf(response), hot[k])
        }
        assert.deepStrictEqual(after.reached, ["index"])

        // An isolate that still counts the day hot reaches its emptied
        // object, which answers the same from R2.
        for (const [k, resource] of asked.entries())
          assert.strictEqual(
            yield* bodyOf(yield* sealed.day.recorded(resource)),
            hot[k]
          )
      })
  )

  it.effect(
    "moves and answers two levels as full as a day records them",
    () =>
      Effect.gen(function* () {
        // Order `order` of page `page` of snapshot `snapshot`.
        const number = (snapshot: number, page: number, order: number) =>
          `20261109${String(snapshot).padStart(2, "0")}${String(page).padStart(2, "0")}${String(order).padStart(3, "0")}`
        const prices = [23_300, 23_325]
        const sealed = yield* sealedDay(
          Effect.fnUntraced(function* (day) {
            for (let snapshot = 0; snapshot < SNAPSHOTS_PER_LEVEL; snapshot++) {
              yield* at(`09:${10 + snapshot}:00`)
              for (const price of prices)
                for (let page = 0; page < PAGES_PER_SNAPSHOT; page++)
                  yield* day.orderQueue(
                    "UNTR",
                    price,
                    queuePage(
                      Array.from({ length: 100 }, (_, order) =>
                        number(snapshot, page, order)
                      ),
                      undefined,
                      true
                    ),
                    page === 0 ? undefined : number(snapshot, page - 1, 99)
                  )
            }
          })
        )
        assert.isTrue(yield* moved(sealed))
        const levels = [...sealed.days.objects.keys()].filter((key) =>
          key.includes("/order-queue/")
        )
        assert.lengthOf(levels, 2)
        // A full level is about 3 MB as JSON, which a cold day's answer holds.
        for (const key of levels)
          assert.isBelow(sealed.days.text(key, true)!.length, 4_000_000)
        const after = yield* worker(sealed)
        for (const price of prices) {
          const latest = yield* decodeOrderQueueAnswer(
            yield* textOf(
              yield* after.get(orderQueueAt("UNTR", price, "12:00:00"))
            )
          )
          assert.isTrue(
            latest._tag === "Recorded" &&
              latest.orders.length === PAGES_PER_SNAPSHOT * 100 &&
              latest.orders.at(-1)?.orderNumber ===
                number(SNAPSHOTS_PER_LEVEL - 1, PAGES_PER_SNAPSHOT - 1, 99)
          )
          const earlier = yield* decodeOrderQueueAnswer(
            yield* textOf(
              yield* after.get(orderQueueAt("UNTR", price, "09:15:30"))
            )
          )
          assert.isTrue(
            earlier._tag === "Recorded" &&
              earlier.orders[0]?.orderNumber === number(5, 0, 0)
          )
        }
        assert.deepStrictEqual(after.reached, ["index"])
      }),
    60_000
  )

  it.effect(
    "moves every recorded Order queue level, past a step's 100",
    () =>
      Effect.gen(function* () {
        const prices = Array.from({ length: 205 }, (_, k) => 22_300 + 5 * k)
        const sealed = yield* sealedDay(
          Effect.fnUntraced(function* (day) {
            yield* at("09:05:00")
            for (const price of prices)
              yield* day.orderQueue(
                "UNTR",
                price,
                queuePage(["20261109000101"])
              )
          })
        )
        assert.isTrue(yield* moved(sealed))
        const after = yield* worker(sealed)
        for (const price of prices) {
          const answer = yield* decodeOrderQueueAnswer(
            yield* textOf(
              yield* after.get(orderQueueAt("UNTR", price, "12:00:00"))
            )
          )
          assert.strictEqual(answer._tag, "Recorded", String(price))
        }
        assert.deepStrictEqual(after.reached, ["index"])
      }),
    10_000
  )

  it.effect(
    "backfills its lots by minute from its stored candles as its object answered them, once, and never a day still hot",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay()
        const body = yield* textOf(yield* sealed.day.dayVolumes)
        assert.strictEqual(
          yield* backfillDayVolumes(sealed.days.bucket, DAY),
          "NotCold"
        )
        assert.isFalse(sealed.days.objects.has(VOLUMES))

        assert.isTrue(yield* moved(sealed))
        sealed.days.objects.delete(VOLUMES)
        assert.strictEqual(
          yield* backfillDayVolumes(sealed.days.bucket, DAY),
          "Stored"
        )
        const cold = yield* sealed.day.dayVolumes
        assert.strictEqual(cold.status, 200)
        assert.strictEqual(yield* textOf(cold), body)
        assert.strictEqual(
          yield* backfillDayVolumes(sealed.days.bucket, DAY),
          "Present"
        )
      })
  )

  it.effect(
    "backfills every code a listing pages through, and stores nothing when a stored candle answer doesn't decode",
    () =>
      Effect.gen(function* () {
        const sealed = yield* sealedDay((day) =>
          day.trades([
            stockbitTrade({
              number: 3,
              time: "09:00:30.000",
              price: 9_000,
              lots: 7,
              code: "BBCA",
            }),
          ])
        )
        const body = yield* textOf(yield* sealed.day.dayVolumes)
        assert.include(body, '["BBCA",')
        assert.isTrue(yield* moved(sealed))
        sealed.days.objects.delete(VOLUMES)
        const paged = memoryDayBucket(1)
        for (const [key, bytes] of sealed.days.objects)
          paged.objects.set(key, bytes)
        assert.strictEqual(
          yield* backfillDayVolumes(paged.bucket, DAY),
          "Stored"
        )
        assert.strictEqual(paged.text(VOLUMES), body)

        const undecoded = `${ANSWERS}/candles/UNTR.json.gz`
        sealed.days.objects.set(
          undecoded,
          gzipSync(new TextEncoder().encode("{}"))
        )
        const failed = yield* Effect.flip(
          backfillDayVolumes(sealed.days.bucket, DAY)
        )
        assert.strictEqual(failed._tag, "StoredCandlesUnread")
        assert.include(
          failed.message,
          `Reading ${undecoded} failed: Missing key`
        )
        assert.isFalse(sealed.days.objects.has(VOLUMES))
      })
  )

  it.effect("stays cold in the strip through a retried seal's row", () =>
    Effect.gen(function* () {
      const index = yield* makeDayIndex(memorySql())
      const row = { day: DAY, trades: 2, gap: false }
      yield* index.record(row)
      yield* index.markCold(DAY)
      yield* index.markCold(DAY)
      yield* index.record(row)
      // A day with no row isn't listed.
      yield* index.markCold(WibDate.make("2026-11-10"))
      assert.deepStrictEqual(yield* stripDays(index), [{ ...row, cold: true }])
    })
  )

  it.effect("does not move before its seal", () =>
    Effect.gen(function* () {
      yield* at("10:00:00")
      const days = memoryDayBucket()
      const index = yield* makeDayIndex(memorySql())
      const day = yield* tradingDay(memorySql(), [], undefined, {
        bucket: Effect.succeed(days.bucket),
        markCold: index.markCold(DAY),
      })
      assert.isFalse(yield* moved({ day }))
      assert.strictEqual(days.objects.size, 0)
    })
  )
})
