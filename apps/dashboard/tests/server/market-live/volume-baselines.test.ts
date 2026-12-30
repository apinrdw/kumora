// Volume baselines (spec apinrdw/kumora#974, ticket #978): a sealed day
// answers every stock's regular-board lots by minute, and today's object
// folds the recorded days before it once a day into each code's mean volume
// up to each minute, which the books' figures carry as the denominator of
// Relative volume.
import { assert, describe, it } from "@effect/vitest"
import {
  StockCode,
  WibDate,
  decodeViewerDown,
  type BookFigures,
} from "@workspace/relay"
import { WorkerEnv } from "@workspace/server"
import { Cause, Effect, Logger } from "effect"
import { gzipSync } from "node:zlib"
import { TestClock } from "effect/testing"

import { stripDays } from "@/server/market-live/day-calls"
import type { Sql, SqlValue } from "@/server/market-live/day-store"
import type { EarlierDays } from "@/server/market-live/volume-baselines"

import { stockbitTrade, tradingDay, withLines } from "./day-harness"
import { doubleField, messageField, stringField, varintField } from "./protobuf"
import { memorySql } from "./sql"

const UNTR = StockCode.make("UNTR")
const TODAY = WibDate.make("2026-11-09")

// 09:00 and 09:01 WIB, as minutes of the day.
const NINE = 540
const ONE_PAST = 541

const at = (instant: string) => TestClock.setTime(Date.parse(instant))

// IHSG's `liveprice` frame as of `time` on 2026-11-09.
const indexPrice = (time: string, last: number, shares: number) =>
  Uint8Array.from(
    messageField(9, [
      ...stringField(1, "IHSG"),
      ...doubleField(2, last),
      ...doubleField(3, shares),
      ...doubleField(7, 10),
      ...stringField(11, `2026-11-09T${time}+07:00`),
      ...doubleField(14, last * shares),
      ...varintField(18, 1),
    ])
  )

// A day's answer: each code's lots by minute.
const answered = (
  codes: ReadonlyArray<
    readonly [string, ReadonlyArray<readonly [number, number]>]
  >
) => new Response(JSON.stringify({ codes }))

// UNTR traded `nine` lots at 09:00 and `onePast` at 09:01.
const untrDay = (nine: number, onePast: number) =>
  answered([
    [
      "UNTR",
      [
        [NINE, nine],
        [ONE_PAST, onePast],
      ],
    ],
    ["BBCA", [[NINE, 1]]],
  ])

// The recorded days before today, newest first: UNTR traded on six of them;
// 10-30 it didn't, and 10-29's object answers 404, a day the terminal
// didn't keep.
const SIX_DAYS: ReadonlyArray<readonly [string, () => Response]> = [
  ["2026-11-06", () => untrDay(10, 20)],
  ["2026-11-05", () => untrDay(20, 20)],
  ["2026-11-04", () => untrDay(30, 20)],
  ["2026-11-03", () => untrDay(40, 20)],
  ["2026-11-02", () => untrDay(50, 20)],
  ["2026-10-30", () => answered([["BBCA", [[NINE, 1]]]])],
  ["2026-10-29", () => new Response(null, { status: 404 })],
  ["2026-10-28", () => untrDay(60, 20)],
]

// A day's relay gaps answer, each gap from and to WIB times on `date`; one
// without `to` still open at the seal.
const gapsAnswer = (
  date: string,
  gaps: ReadonlyArray<readonly [string, string?]>
) =>
  new Response(
    JSON.stringify({
      gaps: gaps.map(([from, to]) => ({
        from: Date.parse(`${date}T${from}+07:00`),
        ...(to === undefined ? {} : { to: Date.parse(`${date}T${to}+07:00`) }),
      })),
    })
  )

// The index's days, today's own among them, answering their lots as `days`
// says and their relay gaps as `gaps` does, none unless listed, and counting
// each ask of their lots.
const earlier = (
  days: ReadonlyArray<readonly [string, () => Response]>,
  asked: Array<string>,
  gaps: ReadonlyMap<string, () => Response> = new Map()
): EarlierDays => ({
  recorded: Effect.succeed([TODAY, ...days.map(([day]) => WibDate.make(day))]),
  dayVolumes: (date) =>
    Effect.sync(() => {
      asked.push(date)
      const answer = days.find(([day]) => day === date)?.[1]
      return answer === undefined
        ? new Response(null, { status: 404 })
        : answer()
    }),
  dayGaps: (date) =>
    Effect.sync(() => gaps.get(date)?.() ?? gapsAnswer(date, [])),
})

// The index's days as the day index answers its strip, through the
// production read of it, on a Worker whose index Durable Object `fetch`
// answers as `index` says: today's and SIX_DAYS' days.
const throughIndex = (
  index: (strip: Response) => Effect.Effect<Response, Error>,
  asked: Array<string>
): EarlierDays => {
  const strip = () =>
    new Response(
      JSON.stringify({
        days: [TODAY, ...SIX_DAYS.map(([day]) => day)].map((day) => ({
          day,
          trades: 1,
          gap: false,
        })),
      })
    )
  const env = {
    MARKET_LIVE_INDEX: {
      getByName: () => ({
        fetch: () => Effect.runPromise(index(strip())),
      }),
    },
  } as unknown as WorkerEnv["Service"]
  return {
    ...earlier(SIX_DAYS, asked),
    recorded: Effect.map(stripDays, (days) => days.map(({ day }) => day)).pipe(
      Effect.provideService(WorkerEnv, env)
    ),
  }
}

// `sql`, its first statement that `refuses` matches thrown by SQLite
// instead: a query of a table that isn't there.
const refusingOnce = (
  sql: Sql,
  refuses: (query: string, bindings: ReadonlyArray<SqlValue>) => boolean
): Sql => {
  let refused = false
  return {
    ...sql,
    exec: (query, ...bindings) => {
      if (refused || !refuses(query, bindings))
        return sql.exec(query, ...bindings)
      refused = true
      return sql.exec("SELECT * FROM refused_once")
    },
  }
}

// Today's object on `sql` at 09:00:30, its relay connected, with a page
// watching UNTR; UNTR has traded 30 lots.
const today = Effect.fnUntraced(function* (sql: Sql, earlierDays: EarlierDays) {
  yield* at("2026-11-09T09:00:30+07:00")
  const day = yield* tradingDay(sql, [], undefined, undefined, earlierDays)
  const page = yield* day.viewer("BBCA", undefined, ["UNTR"])
  yield* day.trades([
    stockbitTrade({ number: 1, time: "09:00:10", price: 100, lots: 30 }),
  ])
  yield* TestClock.adjust("1 second")
  // UNTR's book figures as the page last holds them.
  const untr = Effect.gen(function* () {
    let figures: BookFigures | undefined
    for (const text of page.sent) {
      const message = yield* decodeViewerDown(text)
      for (const each of message.bookFigures ?? [])
        if (each.code === UNTR) figures = each
    }
    return figures
  })
  return { day, untr }
})

describe("a sealed day's lots by minute", () => {
  it.effect(
    "list each stock's regular-board lots by WIB minute, without indices or other boards; 404 before the seal",
    () =>
      Effect.gen(function* () {
        yield* at("2026-11-09T09:00:00+07:00")
        const day = yield* tradingDay()
        yield* day.trades([
          stockbitTrade({ number: 1, time: "09:00:01", price: 100, lots: 3 }),
          stockbitTrade({ number: 2, time: "09:00:30", price: 101, lots: 2 }),
          stockbitTrade({
            number: 3,
            time: "09:00:40",
            price: 90,
            lots: 500,
            board: "NG",
          }),
          stockbitTrade({ number: 4, time: "09:02:00", price: 102, lots: 4 }),
          stockbitTrade({
            number: 5,
            time: "09:01:00",
            code: "BBCA",
            price: 9_000,
            lots: 1,
          }),
        ])
        yield* day.frames([indexPrice("09:01:00", 7_000, 1_000_000)])
        assert.strictEqual((yield* day.dayVolumes).status, 404)
        yield* at("2026-11-09T17:00:00+07:00")
        yield* day.alarm
        const answer = yield* day.dayVolumes
        assert.strictEqual(answer.status, 200)
        assert.deepStrictEqual(
          JSON.parse(yield* Effect.promise(() => answer.text())),
          {
            codes: [
              ["BBCA", [[541, 1]]],
              [
                "UNTR",
                [
                  [540, 5],
                  [542, 4],
                ],
              ],
            ],
          }
        )
      })
  )
})

describe("today's volume baselines", () => {
  it.effect(
    "ride the books' figures as the mean lots up to the current minute over the code's traded days, past untraded and unkept ones",
    () =>
      Effect.gen(function* () {
        const asked: Array<string> = []
        const live = yield* today(memorySql(), earlier(SIX_DAYS, asked))
        // 09:00: (10 + 20 + 30 + 40 + 50 + 60) / 6.
        assert.deepStrictEqual(yield* live.untr, {
          code: UNTR,
          value: 300_000,
          volume: 30,
          buyValue: 0,
          sellValue: 0,
          baselineVolume: 35,
        })
        // Today's own day is never asked.
        assert.notInclude(asked, TODAY)
        // Into 09:01 with nothing else changing: a delta carries the new
        // minute's, 20 lots more.
        yield* TestClock.adjust("28 seconds")
        assert.strictEqual((yield* live.untr)?.baselineVolume, 35)
        yield* TestClock.adjust("2 seconds")
        assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
      })
  )

  it.effect(
    "ride every viewer's messages for every code with one, whatever it watches, again each minute",
    () =>
      Effect.gen(function* () {
        yield* at("2026-11-09T09:00:30+07:00")
        const day = yield* tradingDay(
          memorySql(),
          [],
          undefined,
          undefined,
          earlier(SIX_DAYS, [])
        )
        const page = yield* day.viewer("TLKM")
        // Each message's baseline volumes the page was sent, in order.
        const sent = Effect.gen(function* () {
          const every: Array<unknown> = []
          for (const text of page.sent) {
            const message = yield* decodeViewerDown(text)
            if (message.baselineVolumes !== undefined)
              every.push({ [message._tag]: message.baselineVolumes })
          }
          return every
        })
        yield* TestClock.adjust("1 second")
        // The read landed after the snapshot: a delta carries them. BBCA
        // traded 1 lot at 09:00 on its six days, UNTR (10 + … + 60) / 6.
        assert.deepStrictEqual(yield* sent, [{ Delta: { BBCA: 1, UNTR: 35 } }])
        // A new viewer's snapshot carries them too.
        const later = yield* day.viewer("TLKM")
        const [snapshot] = later.sent
        assert.deepStrictEqual<unknown>(
          (yield* decodeViewerDown(snapshot ?? "")).baselineVolumes,
          { BBCA: 1, UNTR: 35 }
        )
        // Nothing more within the minute; at 09:01, UNTR's 20 lots more.
        yield* TestClock.adjust("28 seconds")
        assert.lengthOf(yield* sent, 1)
        yield* TestClock.adjust("2 seconds")
        assert.deepStrictEqual((yield* sent).at(-1), {
          Delta: { BBCA: 1, UNTR: 55 },
        })
      })
  )

  it.effect("warn of each listed day that answers no lots", () =>
    withLines("A recorded day has no lots; not kept", (lines) =>
      Effect.gen(function* () {
        const live = yield* today(memorySql(), earlier(SIX_DAYS, []))
        assert.strictEqual((yield* live.untr)?.baselineVolume, 35)
        assert.deepStrictEqual(lines, [{ date: "2026-10-29" }])
      })
    )
  )

  it.effect(
    "are read once a day: a restarted object keeps them and asks no day again",
    () =>
      Effect.gen(function* () {
        const asked: Array<string> = []
        const sql = memorySql()
        yield* today(sql, earlier(SIX_DAYS, asked))
        const once = asked.length
        yield* (yield* today(sql, earlier(SIX_DAYS, asked))).day.evicted
        const restarted = yield* today(sql, earlier(SIX_DAYS, asked))
        assert.strictEqual((yield* restarted.untr)?.baselineVolume, 35)
        assert.strictEqual(asked.length, once)
      })
  )

  it.effect(
    "a failed read leaves the figures flowing without one, and is tried again a minute on",
    () =>
      Effect.gen(function* () {
        let refuse = true
        const asked: Array<string> = []
        const days = SIX_DAYS.map(
          ([day, answer]) =>
            [
              day,
              () =>
                refuse && day === "2026-11-04"
                  ? new Response(null, { status: 500 })
                  : answer(),
            ] as const
        )
        const live = yield* today(memorySql(), earlier(days, asked))
        const figures = yield* live.untr
        assert.strictEqual(figures?.volume, 30)
        assert.isUndefined(figures?.baselineVolume)
        refuse = false
        yield* TestClock.adjust("1 minute")
        yield* TestClock.adjust("1 second")
        // Now 09:01: 35 lots by 09:00, 20 more by 09:01.
        assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
      })
  )

  it.effect(
    "a day index that can't be reached is tried again a minute on",
    () =>
      Effect.gen(function* () {
        let reached = false
        const asked: Array<string> = []
        const index = (strip: Response) => {
          if (reached) return Effect.succeed(strip)
          reached = true
          return Effect.fail(new TypeError("Network connection lost"))
        }
        const live = yield* today(memorySql(), throughIndex(index, asked))
        assert.isUndefined((yield* live.untr)?.baselineVolume)
        yield* TestClock.adjust("1 minute")
        yield* TestClock.adjust("1 second")
        assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
      })
  )

  it.effect("a day index answering an error is tried again a minute on", () =>
    Effect.gen(function* () {
      let served = false
      const index = (strip: Response) => {
        if (served) return Effect.succeed(strip)
        served = true
        return Effect.succeed(new Response("overloaded", { status: 503 }))
      }
      const live = yield* today(memorySql(), throughIndex(index, []))
      assert.isUndefined((yield* live.untr)?.baselineVolume)
      yield* TestClock.adjust("1 minute")
      yield* TestClock.adjust("1 second")
      assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
    })
  )

  for (const [what, refuses] of [
    [
      "its rows",
      (query: string) => query.startsWith("INSERT INTO volume_baselines"),
    ],
    [
      "the fact of its days",
      (query: string, bindings: ReadonlyArray<SqlValue>) =>
        query.includes("INTO facts") && bindings[0] === "volume-baselines",
    ],
  ] as const)
    it.effect(
      `storage refusing ${what} is logged with why, and tried again a minute on`,
      () => {
        const causes: Array<string> = []
        const capture = Logger.make(({ cause }) => {
          if (cause.reasons.length > 0) causes.push(Cause.pretty(cause))
        })
        return Effect.gen(function* () {
          const asked: Array<string> = []
          const live = yield* today(
            refusingOnce(memorySql(), refuses),
            earlier(SIX_DAYS, asked)
          )
          assert.isUndefined((yield* live.untr)?.baselineVolume)
          assert.lengthOf(causes, 1)
          assert.include(
            causes[0],
            "Storing the volume baselines failed: no such table: refused_once"
          )
          yield* TestClock.adjust("1 minute")
          yield* TestClock.adjust("1 second")
          assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
        }).pipe(Effect.provide(Logger.layer([capture])))
      }
    )

  it.effect(
    "a day whose answer doesn't decode is a day not kept: asking again gets the same answer",
    () =>
      Effect.gen(function* () {
        const asked: Array<string> = []
        const days = SIX_DAYS.map(
          ([day, answer]) =>
            [
              day,
              day === "2026-11-04"
                ? () => answered([["UNTR", [[NINE, Number.NaN]]]])
                : answer,
            ] as const
        )
        const live = yield* today(memorySql(), earlier(days, asked))
        // 09:00: (10 + 20 + 40 + 50 + 60) / 5, without 11-04's 30.
        assert.strictEqual((yield* live.untr)?.baselineVolume, 36)
        const once = asked.length
        yield* TestClock.adjust("2 minutes")
        assert.strictEqual(asked.length, once)
      })
  )

  it.effect("leave a code with fewer than 5 traded days without one", () =>
    Effect.gen(function* () {
      const live = yield* today(memorySql(), earlier(SIX_DAYS.slice(0, 6), []))
      // Four of these days UNTR traded on, and 10-28 is past them.
      const fewer = yield* today(memorySql(), earlier(SIX_DAYS.slice(1, 6), []))
      assert.strictEqual((yield* live.untr)?.baselineVolume, 30)
      const figures = yield* fewer.untr
      assert.strictEqual(figures?.volume, 30)
      assert.isUndefined(figures?.baselineVolume)
    })
  )

  it.effect(
    "leave out a partial day: one with a relay gap of a minute or more inside session 1 or 2",
    () =>
      Effect.gen(function* () {
        const gaps = new Map([
          // A minute and a half inside session 1.
          [
            "2026-11-04",
            () => gapsAnswer("2026-11-04", [["10:00:00", "10:01:30"]]),
          ],
          // 59 s, a long one in the break, and one across it with 30 s of
          // each session: kept.
          [
            "2026-11-05",
            () =>
              gapsAnswer("2026-11-05", [
                ["09:10:00", "09:10:59"],
                ["12:05:00", "13:25:00"],
                ["11:59:31", "13:30:30"],
              ]),
          ],
        ])
        const asked: Array<string> = []
        const live = yield* today(memorySql(), earlier(SIX_DAYS, asked, gaps))
        // 09:00: (10 + 20 + 40 + 50 + 60) / 5, without 11-04's 30.
        assert.strictEqual((yield* live.untr)?.baselineVolume, 36)
        // A partial day's lots are never asked for.
        assert.notInclude(asked, "2026-11-04")
      })
  )

  it.effect(
    "read a cold day's relay gaps as its object answers them, gzipped",
    () =>
      Effect.gen(function* () {
        const gzipped = gzipSync(
          yield* Effect.promise(() =>
            gapsAnswer("2026-11-04", [["10:00:00", "10:01:30"]]).text()
          )
        )
        const gaps = new Map([
          [
            "2026-11-04",
            () =>
              new Response(gzipped, {
                headers: { "Content-Encoding": "gzip" },
              }),
          ],
        ])
        const live = yield* today(memorySql(), earlier(SIX_DAYS, [], gaps))
        assert.strictEqual((yield* live.untr)?.baselineVolume, 36)
      })
  )

  it.effect(
    "a day without relay gaps stored has none known, as the replay reads it",
    () =>
      Effect.gen(function* () {
        const gaps = new Map([
          ["2026-11-04", () => new Response(null, { status: 404 })],
        ])
        const live = yield* today(memorySql(), earlier(SIX_DAYS, [], gaps))
        assert.strictEqual((yield* live.untr)?.baselineVolume, 35)
      })
  )

  it.effect(
    "a day whose relay gaps don't decode is a day not kept, with a warning",
    () =>
      withLines("A day's relay gaps don't decode; not kept", (lines) =>
        Effect.gen(function* () {
          const gaps = new Map([
            ["2026-11-04", () => new Response('{"gaps":[{"from":"noon"}]}')],
          ])
          const live = yield* today(memorySql(), earlier(SIX_DAYS, [], gaps))
          assert.strictEqual((yield* live.untr)?.baselineVolume, 36)
          assert.deepStrictEqual(lines, [{ date: "2026-11-04" }])
        })
      )
  )

  it.effect(
    "a day refusing its relay gaps fails the read, which is tried again a minute on",
    () =>
      Effect.gen(function* () {
        let refuse = true
        const gaps = new Map([
          [
            "2026-11-04",
            () =>
              refuse
                ? new Response(null, { status: 500 })
                : gapsAnswer("2026-11-04", []),
          ],
        ])
        const live = yield* today(memorySql(), earlier(SIX_DAYS, [], gaps))
        assert.isUndefined((yield* live.untr)?.baselineVolume)
        refuse = false
        yield* TestClock.adjust("1 minute")
        yield* TestClock.adjust("1 second")
        assert.strictEqual((yield* live.untr)?.baselineVolume, 55)
      })
  )
})
