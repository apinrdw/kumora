// A recorded day's GETs against a Worker answering each status: only a 404
// means nothing was recorded; a failing Worker fails, so the page's caches
// never hold a failure as a missing chunk.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { DateTime, Effect, Option } from "effect"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import * as HttpClientResponse from "effect/http/HttpClientResponse"
import { TestClock } from "effect/testing"

import {
  fetchOrderQueue,
  fetchRecordedBookChunk,
  followSweepBrokers,
} from "@workspace/client"

const DAY = WibDate.make("2026-11-09")
const BBCA = StockCode.make("BBCA")
const MINUTE = DateTime.makeUnsafe("2026-11-09T02:00:00Z")

// A Worker answering every GET with `status`; the relative path needs an
// origin outside a browser.
const worker = (status: number) =>
  HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response("Recorded day not served", { status })
      )
    )
  ).pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl("http://dashboard.test"))
  )

const bookChunkFrom = (status: number) =>
  fetchRecordedBookChunk(DAY, BBCA, MINUTE).pipe(
    Effect.provideService(HttpClient.HttpClient, worker(status))
  )

// The day strip's answer, listing DAY, cold when `cold` says so; none for
// any other GET. The strip is read on each GET, past any copy.
const stripAnswer = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  cold: boolean
) =>
  url.pathname === "/market-live/days"
    ? Option.some(
        HttpClientResponse.fromWeb(
          request,
          new Response(
            JSON.stringify({
              days: [
                { day: DAY, trades: 10, gap: false, ...(cold ? { cold } : {}) },
              ],
            })
          )
        )
      )
    : Option.none()

// A Worker answering each sweep brokers GET of BBCA with one more whole sweep
// than the last, the day complete from the `completeFrom`th GET on, and its
// first `failing` GETs answered 503; it records whether each GET went past
// the browser's copy. The `n`th answer says whether the day takes codes as
// `takes(n)` does, until it completes by default, and says nothing when
// that is undefined. Its day strip says the day is cold once `coldAfter`
// GETs were answered (0: from the start), or once `turnCold` ran.
const sweepBrokersWorker = (
  completeFrom: number,
  failing = 0,
  coldAfter = Number.POSITIVE_INFINITY,
  takes: (answered: number) => boolean | undefined = (answered) =>
    answered < completeFrom
) => {
  const asked: Array<boolean> = []
  let coldNow = false
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const strip = stripAnswer(
        request,
        url,
        coldNow || asked.length >= coldAfter
      )
      if (Option.isSome(strip)) return strip.value
      asked.push(
        Option.isSome(yield* Effect.serviceOption(FetchHttpClient.RequestInit))
      )
      if (asked.length <= failing)
        return HttpClientResponse.fromWeb(
          request,
          new Response("Worker failing", { status: 503 })
        )
      const sweeps = asked.map((_, index) => [String(index + 1), []])
      const takesCodes = takes(asked.length)
      return HttpClientResponse.fromWeb(
        request,
        new Response(
          JSON.stringify({
            code: "BBCA",
            sweeps,
            complete: asked.length >= completeFrom,
            ...(takesCodes === undefined ? {} : { takesCodes }),
          })
        )
      )
    })
  ).pipe(
    HttpClient.mapRequest(HttpClientRequest.prependUrl("http://dashboard.test"))
  )
  const turnCold = () => {
    coldNow = true
  }
  return { asked, client, turnCold }
}

// 00:00 WIB the night after DAY, which ends no follow by itself.
const DAY_END = Date.parse("2026-11-09T17:00:00Z")

describe("following a recorded day's sweep brokers", () => {
  it.effect(
    "while its answer says the day takes codes, asks again every 30 s past the browser's copy, and stops once it says not",
    () => {
      const brokersFrom = sweepBrokersWorker(3)
      return Effect.gen(function* () {
        const shown: Array<
          [sweeps: number, complete: boolean, asksAgain: boolean]
        > = []
        yield* Effect.forkChild(
          followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
            shown.push([answer.sweeps.length, answer.complete, asksAgain])
          )
        )
        yield* TestClock.adjust("29 seconds")
        assert.deepStrictEqual(brokersFrom.asked, [false])
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(brokersFrom.asked, [false, true])
        yield* TestClock.adjust("30 seconds")
        yield* TestClock.adjust("5 minutes")
        assert.deepStrictEqual(brokersFrom.asked, [false, true, true])
        assert.deepStrictEqual(shown, [
          [1, false, true],
          [2, false, true],
          [3, true, false],
        ])
      }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
    }
  )

  it.effect("a failed first ask is asked again 30 s later", () => {
    const brokersFrom = sweepBrokersWorker(2, 1)
    return Effect.gen(function* () {
      const shown: Array<
        [sweeps: number, complete: boolean, asksAgain: boolean]
      > = []
      yield* Effect.forkChild(
        followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
          shown.push([answer.sweeps.length, answer.complete, asksAgain])
        )
      )
      yield* TestClock.adjust("30 seconds")
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(brokersFrom.asked, [false, true])
      assert.deepStrictEqual(shown, [[2, true, false]])
    }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
  })

  it.effect("a 401 on the first ask ends it with SignInRequired", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(followSweepBrokers(DAY, BBCA, () => {}))
      assert.strictEqual(error._tag, "SignInRequired")
    }).pipe(Effect.provideService(HttpClient.HttpClient, worker(401)))
  )

  it.effect("asks once for a cold day, though its codes are incomplete", () => {
    const brokersFrom = sweepBrokersWorker(Number.POSITIVE_INFINITY, 0, 0)
    return Effect.gen(function* () {
      const shown: Array<
        [sweeps: number, complete: boolean, asksAgain: boolean]
      > = []
      yield* Effect.forkChild(
        followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
          shown.push([answer.sweeps.length, answer.complete, asksAgain])
        )
      )
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(brokersFrom.asked, [false])
      assert.deepStrictEqual(shown, [[1, false, false]])
    }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
  })

  it.effect("a cold day's failed first ask is asked again 30 s later", () => {
    const brokersFrom = sweepBrokersWorker(Number.POSITIVE_INFINITY, 1, 0)
    return Effect.gen(function* () {
      const shown: Array<
        [sweeps: number, complete: boolean, asksAgain: boolean]
      > = []
      yield* Effect.forkChild(
        followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
          shown.push([answer.sweeps.length, answer.complete, asksAgain])
        )
      )
      yield* TestClock.adjust("30 seconds")
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(brokersFrom.asked, [false, true])
      assert.deepStrictEqual(shown, [[2, false, false]])
    }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
  })

  it.effect(
    "asks again for a day the strip names hot, until a later strip names it cold",
    () => {
      const brokersFrom = sweepBrokersWorker(Number.POSITIVE_INFINITY)
      return Effect.gen(function* () {
        const shown: Array<
          [sweeps: number, complete: boolean, asksAgain: boolean]
        > = []
        yield* Effect.forkChild(
          followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
            shown.push([answer.sweeps.length, answer.complete, asksAgain])
          )
        )
        yield* TestClock.adjust("10 seconds")
        brokersFrom.turnCold()
        yield* TestClock.adjust("20 seconds")
        yield* TestClock.adjust("5 minutes")
        assert.deepStrictEqual(brokersFrom.asked, [false, true])
        assert.deepStrictEqual(shown, [
          [1, false, true],
          [2, false, false],
        ])
      }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
    }
  )

  it.effect(
    "asks once more past the browser's copy for a day that turns cold as its answer comes back",
    () => {
      const brokersFrom = sweepBrokersWorker(Number.POSITIVE_INFINITY, 0, 1)
      return Effect.gen(function* () {
        const shown: Array<
          [sweeps: number, complete: boolean, asksAgain: boolean]
        > = []
        yield* Effect.forkChild(
          followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
            shown.push([answer.sweeps.length, answer.complete, asksAgain])
          )
        )
        yield* TestClock.adjust("30 seconds")
        yield* TestClock.adjust("5 minutes")
        assert.deepStrictEqual(brokersFrom.asked, [false, true])
        assert.deepStrictEqual(shown, [
          [1, false, true],
          [2, false, false],
        ])
      }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
    }
  )

  it.effect("asks once for a day that takes no more codes", () => {
    const brokersFrom = sweepBrokersWorker(1)
    return Effect.gen(function* () {
      yield* Effect.forkChild(followSweepBrokers(DAY, BBCA, () => {}))
      yield* TestClock.adjust("5 minutes")
      assert.deepStrictEqual(brokersFrom.asked, [false])
    }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
  })

  // Spec apinrdw/kumora#627: a rebuild can hold its move past midnight,
  // while the walks still send order numbers.
  it.effect(
    "keeps asking a complete day every 30 s, past 00:00 WIB after it too, while its answer says it takes codes",
    () => {
      const brokersFrom = sweepBrokersWorker(
        1,
        0,
        Number.POSITIVE_INFINITY,
        (answered) => answered < 3
      )
      return Effect.gen(function* () {
        yield* TestClock.setTime(DAY_END + 60_000)
        const shown: Array<
          [sweeps: number, complete: boolean, asksAgain: boolean]
        > = []
        yield* Effect.forkChild(
          followSweepBrokers(DAY, BBCA, (answer, asksAgain) =>
            shown.push([answer.sweeps.length, answer.complete, asksAgain])
          )
        )
        yield* TestClock.adjust("30 seconds")
        yield* TestClock.adjust("30 seconds")
        yield* TestClock.adjust("5 minutes")
        assert.deepStrictEqual(brokersFrom.asked, [false, true, true])
        assert.deepStrictEqual(shown, [
          [1, true, true],
          [2, true, true],
          [3, true, false],
        ])
      }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
    }
  )

  it.effect(
    "asks once when its answer doesn't say the day takes codes, as one a move stored before it could",
    () => {
      const brokersFrom = sweepBrokersWorker(
        Number.POSITIVE_INFINITY,
        0,
        Number.POSITIVE_INFINITY,
        () => undefined
      )
      return Effect.gen(function* () {
        yield* Effect.forkChild(followSweepBrokers(DAY, BBCA, () => {}))
        yield* TestClock.adjust("5 minutes")
        assert.deepStrictEqual(brokersFrom.asked, [false])
      }).pipe(Effect.provideService(HttpClient.HttpClient, brokersFrom.client))
    }
  )
})

describe("a recorded day's GETs", () => {
  it.effect("a 404 means the code had no book by then", () =>
    Effect.gen(function* () {
      const chunk = yield* bookChunkFrom(404)
      assert.isTrue(Option.isNone(chunk))
    })
  )

  it.effect("a 401 fails SignInRequired", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(bookChunkFrom(401))
      assert.strictEqual(error._tag, "SignInRequired")
    })
  )

  for (const status of [500, 503])
    it.effect(`a ${status} fails rather than answering no book`, () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(bookChunkFrom(status))
        assert.strictEqual(error._tag, "HttpClientError")
      })
    )
})

describe("an Order queue's GET", () => {
  const orderQueueFrom = (status: number) =>
    fetchOrderQueue(DAY, { code: BBCA, price: 9_000 }).pipe(
      Effect.provideService(HttpClient.HttpClient, worker(status))
    )

  it.effect("tells a fetch that ran out of time from one that failed", () =>
    Effect.gen(function* () {
      const late = yield* Effect.flip(orderQueueFrom(504))
      assert.strictEqual(late._tag, "OrderQueueTimedOut")
      for (const status of [500, 502]) {
        const error = yield* Effect.flip(orderQueueFrom(status))
        assert.strictEqual(error._tag, "HttpClientError")
      }
    })
  )
})
