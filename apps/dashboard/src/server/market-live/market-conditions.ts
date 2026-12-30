// What every viewer of a trading day is told besides the tape: the market
// conditions (the market phase, each feed's freshness and the relay gaps)
// and the indicative prices (spec apinrdw/kumora#138, "Feed freshness" and
// "Indicative price"). Time is read only through Effect's Clock.
import {
  auctionAt,
  expectedStretches,
  isTradingDay,
  marketMomentAt,
  nextOpenAfter,
  streamingStartOf,
  wibDateAt,
  wibDayEnd,
  wibDayStart,
  type IndicativePrice,
  type IngestUp,
  type MarketConditions,
  type StockCode,
  type WibDate,
} from "@workspace/relay"
import { DateTime, Effect } from "effect"

import { makeFeedHealth, type DownRecord } from "./feed-health.ts"
import { ajaibIndicative, stockbitIndicative } from "./indicative.ts"
import { newerThanHeld } from "./late-frames.ts"

// The phase at `now`, and when the market next opens while it is shut. A year
// past the baked schedule reads closed.
const phaseAt = Effect.fnUntraced(function* (now: DateTime.Utc) {
  const moment = yield* marketMomentAt(now).pipe(
    Effect.catchTag("ScheduleYearMissing", () =>
      Effect.succeed({ phase: "closed" as const })
    )
  )
  const shut = moment.phase === "closed" || moment.phase === "holiday"
  const nextOpen = shut ? yield* nextOpenAfter(now) : undefined
  return nextOpen === undefined
    ? { phase: moment.phase }
    : { phase: moment.phase, nextOpen }
})

const sameIndicative = (a: IndicativePrice, b: IndicativePrice | undefined) =>
  Effect.succeed(
    b !== undefined &&
      a.price === b.price &&
      a.volume === b.volume &&
      DateTime.Equivalence(a.at, b.at)
  )

export const makeMarketConditions = Effect.fnUntraced(function* (
  date: WibDate,
  // Whether the standby feed's trades are in use (standby.ts).
  standbyInUse: Effect.Effect<boolean>
) {
  const stretches = yield* expectedStretches(date).pipe(
    Effect.catchTag("ScheduleYearMissing", () => Effect.succeed([]))
  )
  // The record of feed up and down stretches starts at the day's
  // midnight WIB. The trading day stores it with every flush, so an object
  // that restarts keeps the morning's record, and shows only the time from
  // its restart to the relay's next frame as down.
  const health = yield* makeFeedHealth({
    stretches,
    since: yield* wibDayStart(date),
  })
  const stockbit = new Map<StockCode, IndicativePrice>()
  const ajaib = new Map<StockCode, IndicativePrice>()
  // What viewers were last sent per code, and the codes to look at again.
  const sent = new Map<StockCode, IndicativePrice>()
  const dirty = new Set<StockCode>()
  let stockbitLive = false

  const conditions = Effect.gen(function* () {
    const now = yield* DateTime.now
    const feeds = yield* health.conditionsAt(now)
    const live = feeds.feeds.Stockbit === "live"
    if (live !== stockbitLive) {
      // The fallback switches source for every code.
      stockbitLive = live
      for (const code of [...stockbit.keys(), ...ajaib.keys()]) dirty.add(code)
    }
    const phase = yield* phaseAt(now)
    // A market that shut on the standby feed takes no more trades from it.
    const shut = phase.phase === "closed" || phase.phase === "holiday"
    const market: MarketConditions = {
      ...phase,
      ...feeds,
      ...(!shut && (yield* standbyInUse) ? { backup: true } : {}),
    }
    return market
  })

  // Decision: an indicative price is served only while the auction of its time runs
  // (apps/dashboard/docs/adr/0089-indicative-prices-are-served-only-during-their-auction.md)
  const indicativeOf = Effect.fnUntraced(function* (code: StockCode) {
    const running = yield* auctionAt(yield* DateTime.now)
    if (running === undefined) return undefined
    const current = Effect.fnUntraced(function* (
      store: Map<StockCode, IndicativePrice>
    ) {
      const held = store.get(code)
      if (held === undefined) return undefined
      const auction = yield* auctionAt(held.at)
      return auction?.date === running.date && auction.phase === running.phase
        ? held
        : undefined
    })
    return stockbitLive
      ? ((yield* current(stockbit)) ?? (yield* current(ajaib)))
      : ((yield* current(ajaib)) ?? (yield* current(stockbit)))
  })

  // Every code's indicative price that changed since the last call, from the
  // feed the last read of `conditions` found in use: the delta that carries
  // them reads those first, once for all of it.
  const indicativeChanges = Effect.gen(function* () {
    const changed: Array<IndicativePrice> = []
    for (const code of dirty) {
      const current = yield* indicativeOf(code)
      if (
        current === undefined ||
        (yield* sameIndicative(current, sent.get(code)))
      )
        continue
      sent.set(code, current)
      changed.push(current)
    }
    dirty.clear()
    return changed
  })

  // Whether a code's indicative price may have changed since the last
  // indicativeChanges.
  const indicativePending = Effect.sync(() => dirty.size > 0)

  // A frame not newer than the price held, the other connection delivering
  // late, changes nothing.
  const keep = Effect.fnUntraced(function* (
    store: Map<StockCode, IndicativePrice>,
    prices: ReadonlyArray<IndicativePrice>
  ) {
    for (const price of prices) {
      if (!(yield* newerThanHeld(price.at, store.get(price.code)?.at))) continue
      store.set(price.code, price)
      dirty.add(price.code)
    }
  })

  // One envelope from a ready relay: a trade stream's frames and ping replies
  // are signs of life, a reported close takes that connection away. Ajaib's
  // on-demand frames answer a subscription and say nothing about its tape.
  const ingest = Effect.fnUntraced(function* (message: IngestUp) {
    const now = yield* DateTime.now
    yield* health.online
    if (message._tag === "Frames") {
      if (message.feed === "Stockbit" || message.stream === "trade")
        yield* health.sign(message.feed, message.connection, now)
      if (message.feed === "Stockbit")
        yield* keep(stockbit, yield* stockbitIndicative(date, message.frames))
      else yield* keep(ajaib, yield* ajaibIndicative(date, message.frames))
    }
    if (message._tag === "FeedStatus") {
      if (message.status === "alive")
        yield* health.sign(message.feed, message.connection, now)
      if (message.status === "closed")
        yield* health.closed(message.feed, message.connection, now)
    }
  })

  const relayOnline = health.online
  const relayOffline = Effect.flatMap(DateTime.now, health.offline)

  // The feeds' down stretches an object stored before it restarted now.
  const restore = (record: DownRecord) =>
    Effect.flatMap(DateTime.now, (now) => health.restore(record, now))

  // Decision: the conditions check runs only while time alone can turn the conditions
  // (apps/dashboard/docs/adr/0179-the-conditions-check-runs-only-while-time-can-turn-the-conditions.md)
  //
  // The next instant time alone can turn the conditions, none while they may
  // turn any second: in Streaming hours, or with a feed's lag in its window.
  // Outside them every phase is fixed until midnight WIB, or until 08:40 on
  // a trading day, and silence counts only in stretches that expect trades.
  const quietUntil = Effect.gen(function* () {
    const now = yield* DateTime.now
    if (!(yield* health.lagsSettled(now))) return undefined
    const moment = yield* marketMomentAt(now).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(undefined))
    )
    if (moment?.streaming === true) return undefined
    const today = yield* wibDateAt(now)
    const midnight = yield* wibDayEnd(today)
    const trading = yield* isTradingDay(today).pipe(
      Effect.catchTag("ScheduleYearMissing", () => Effect.succeed(false))
    )
    if (!trading) return midnight
    const start = yield* streamingStartOf(today)
    return DateTime.isLessThan(now, start) ? start : midnight
  })

  return {
    record: health.record,
    restore,
    ingest,
    recordLags: health.recordLags,
    downSince: health.downSince,
    relayOnline,
    relayOffline,
    conditions,
    quietUntil,
    indicativeOf,
    indicativeChanges,
    indicativePending,
  }
})
