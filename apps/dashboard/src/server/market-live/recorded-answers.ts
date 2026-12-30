// A trading day's recorded day GETs (spec apinrdw/kumora#138, "Recorded day
// loads"), answered from its day store. A day not sealed yet answers what it
// flushed, not cached. A sealed day's answers change only while it takes
// broker codes: Stockbit's walk may correct a trade's board
// (board-corrections.ts), and the bubbles answer (bubblesAnswer), built again
// after the seal and each correction, 404s from midnight.
import {
  encodeRecordedBookEvents,
  encodeRecordedBrokerCodes,
  encodeRecordedCandles,
  encodeRecordedGaps,
  encodeRecordedOrderFlowEvents,
  encodeRecordedSweepBrokers,
  encodeRecordedSweeps,
  encodeRecordedTape,
  type BookEvent,
  type OrderFlowEvent,
  type RecordedResource,
  type RecordedSweeps,
  type RelayGap,
  type StockCode,
  type WibDate,
  MINUTE_MS,
} from "@workspace/relay"
import { Clock, DateTime, Effect } from "effect"

import type { BrokerCodesStore } from "./broker-codes.ts"
import { codeListAnswer, type CodeListStore } from "./code-list.ts"
import { Fact, type makeDayStore } from "./day-store.ts"
import { heatEndOf } from "../../lib/heatmap.ts"
import { heatmapAnswer, type HeatRow } from "./heat-rows.ts"
import { CORRECTABLE_CACHE, SEALED_CACHE, recordedCache } from "./routes.ts"
import type { SweepBrokersStore } from "./sweep-brokers.ts"

// The newest trades a viewer's snapshot carries, and a tape GET at a cursor.
export const SNAPSHOT_TRADES = 200

// A complete day's codes answer is kept a minute, never immutable:
// a later Ajaib or Stockbit batch may still rewrite a trade's codes. An
// incomplete day's is not stored, so the page's recheck sees new codes.
const COMPLETE_CODES_CACHE = "private, max-age=60"

// The bubbles answer is kept a minute, its build's span (spec
// apinrdw/kumora#427, "Backfill GET").
const BUBBLES_CACHE = "private, max-age=60"

const json = (
  text: string | ReadableStream<Uint8Array<ArrayBuffer>>,
  cacheControl: string,
  status = 200
) =>
  Effect.sync(
    () =>
      new Response(text, {
        status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": cacheControl,
        },
      })
  )

const NO_SWEEPS = `"sweeps":[]`

// `answer`, encoded with no sweeps, as a stream with the pieces of `list` in
// their place, each made once the reader asks for it.
// Decision: a sweep brokers answer streams its rows' text, never decoded
// (apps/dashboard/docs/adr/0182-a-sweep-brokers-answer-streams-its-rows-text.md)
const withSweeps = (
  answer: string,
  list: () => Generator<string, void, undefined>
) =>
  Effect.sync(() => {
    const at = answer.indexOf(NO_SWEEPS) + NO_SWEEPS.length - 2
    const pieces = (function* () {
      yield answer.slice(0, at)
      yield* list()
      yield answer.slice(at + 2)
    })()
    const encoder = new TextEncoder()
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull: (controller) => {
        const { done, value } = pieces.next()
        if (done === true) controller.close()
        else controller.enqueue(encoder.encode(value))
      },
    })
  })

// The bubbles answer, as last built: the live day only, its seal included.
// Owner, 2026-11-17: the live date's own body is still answered
// after its seal until midnight; past days 404. It replaces spec
// apinrdw/kumora#427's "Sealed day: ... answers 404". The sealed body keeps
// the live cache. See apinrdw/kumora#436.
export const bubblesAnswer = Effect.fnUntraced(function* <E>(
  past: boolean,
  body: Effect.Effect<string, E>
) {
  return past
    ? yield* json(
        '{"error":"NotFound","message":"Live day only"}',
        SEALED_CACHE,
        404
      )
    : yield* json(yield* body, BUBBLES_CACHE)
})

// What a day's recorded answers read.
interface RecordedDayOf {
  readonly date: WibDate
  readonly store: Effect.Success<ReturnType<typeof makeDayStore>>
  readonly codeList: CodeListStore
  readonly brokerCodes: BrokerCodesStore
  readonly sweepBrokers: SweepBrokersStore
  // Whether the day still takes broker codes.
  readonly takesCodes: Effect.Effect<boolean>
  readonly sealed: boolean
  // The gaps so far, while the day isn't sealed.
  readonly liveGaps: Effect.Effect<ReadonlyArray<RelayGap>>
  // A code's heatmap rows not stored yet, each slice ending by `through`.
  readonly heldHeat: (
    code: StockCode,
    through: number
  ) => Effect.Effect<ReadonlyArray<HeatRow>>
  // Whether the day did not record a code's order books
  // (recorded-books.ts).
  readonly booksNotRecorded: (code: StockCode) => Effect.Effect<boolean>
  // A code's sweeps so far.
  readonly sweeps: (code: StockCode) => Effect.Effect<RecordedSweeps["sweeps"]>
  // A code's book events so far, and whether the day records them.
  readonly bookEvents: (code: StockCode) => Effect.Effect<{
    readonly recorded: boolean
    readonly events: ReadonlyArray<BookEvent>
  }>
  // A code's order flow events so far, and whether the day records them.
  readonly orderFlowEvents: (code: StockCode) => Effect.Effect<{
    readonly recorded: boolean
    readonly events: ReadonlyArray<OrderFlowEvent>
  }>
}

// The caching of an answer a walk may still correct.
// Decision: Stockbit's walk corrects the board of trades only Ajaib supplied
// (apps/dashboard/docs/adr/0206-stockbit-s-walk-corrects-the-board-of-ajaib-s-own-trades.md)
const correctableCache = Effect.fnUntraced(function* (
  day: Pick<RecordedDayOf, "sealed" | "takesCodes">
) {
  return day.sealed && (yield* day.takesCodes)
    ? CORRECTABLE_CACHE
    : yield* recordedCache(day.sealed)
})

export const recordedAnswer = Effect.fnUntraced(function* (
  // Bubbles and the Order queue are answered live (trading-day.ts).
  resource: Exclude<
    RecordedResource,
    { readonly _tag: "Bubbles" | "OrderQueue" }
  >,
  day: RecordedDayOf
) {
  const { store } = day
  const cacheControl = yield* recordedCache(day.sealed)
  const correctable = yield* correctableCache(day)
  switch (resource._tag) {
    case "Codes":
      return yield* codeListAnswer(day.codeList, day.date)
    case "Tape":
      return yield* json(
        yield* encodeRecordedTape({
          trades: yield* store.tradesAt(resource, SNAPSHOT_TRADES),
        }),
        correctable
      )
    // Decision: broker codes and sweep brokers are their own resources, not immutable
    // (apps/dashboard/docs/adr/0093-late-arriving-broker-data-are-their-own-cached-resources.md)
    case "BrokerCodes": {
      const trades = yield* store.tradesAt(resource, SNAPSHOT_TRADES)
      const complete = yield* day.brokerCodes.codesComplete
      return yield* json(
        yield* encodeRecordedBrokerCodes({
          codes: yield* day.brokerCodes.heldCodes(
            trades.map((trade) => trade.tradeNumber)
          ),
          complete,
        }),
        complete ? COMPLETE_CODES_CACHE : "no-store"
      )
    }
    case "Candles": {
      const previous = (yield* store.livePrice(resource.code))?.previous
      return yield* json(
        yield* encodeRecordedCandles({
          code: resource.code,
          ...(previous === undefined ? {} : { previousClose: previous }),
          candles: yield* store.candlesOf(resource.code),
          footprints: yield* store.footprintsOf(resource.code),
        }),
        correctable
      )
    }
    case "Sweeps":
      return yield* json(
        yield* encodeRecordedSweeps({
          code: resource.code,
          sweeps: yield* day.sweeps(resource.code),
        }),
        correctable
      )
    // Decision: broker codes and sweep brokers are their own resources, not immutable
    // (apps/dashboard/docs/adr/0093-late-arriving-broker-data-are-their-own-cached-resources.md)
    case "SweepBrokers": {
      const complete = yield* day.brokerCodes.codesComplete
      return yield* json(
        yield* withSweeps(
          yield* encodeRecordedSweepBrokers({
            code: resource.code,
            sweeps: [],
            complete,
            takesCodes: yield* day.takesCodes,
          }),
          yield* day.sweepBrokers.listOf(resource.code)
        ),
        complete ? COMPLETE_CODES_CACHE : "no-store"
      )
    }
    case "Book": {
      const minute =
        Math.floor(DateTime.toEpochMillis(resource.minute) / MINUTE_MS) *
        MINUTE_MS
      const chunk = yield* store.chunkAt(resource.code, minute)
      return chunk === undefined
        ? yield* json(
            '{"error":"NotFound","message":"Not recorded"}',
            cacheControl,
            404
          )
        : yield* json(chunk, cacheControl)
    }
    case "Heatmap":
      return yield* json(yield* heatmapOf(resource.code, day), cacheControl)
    // Decision: a day without a live reading answers its events not recorded
    // (apps/dashboard/docs/adr/0094-only-a-live-reading-marks-a-day-s-events-recorded.md)
    case "BookEvents":
      return yield* json(
        yield* encodeRecordedBookEvents({
          code: resource.code,
          ...(yield* day.bookEvents(resource.code)),
        }),
        cacheControl
      )
    // Decision: a day without a live reading answers its events not recorded
    // (apps/dashboard/docs/adr/0094-only-a-live-reading-marks-a-day-s-events-recorded.md)
    case "OrderFlowEvents":
      return yield* json(
        yield* encodeRecordedOrderFlowEvents({
          code: resource.code,
          ...(yield* day.orderFlowEvents(resource.code)),
        }),
        cacheControl
      )
    case "Gaps":
      return yield* json(
        day.sealed
          ? ((yield* store.fact(Fact.gaps)) ?? '{"gaps":[]}')
          : yield* encodeRecordedGaps({ gaps: yield* day.liveGaps }),
        cacheControl
      )
  }
})

// A code's heatmap answer: its stored rows, and a live day's held ones.
const heatmapOf = Effect.fnUntraced(function* (
  code: StockCode,
  day: RecordedDayOf
) {
  const stored = yield* day.store.heatmapOf(code)
  return yield* heatmapAnswer(
    code,
    stored,
    yield* heatEndOf(day.date),
    day.sealed
      ? undefined
      : {
          now: yield* Clock.currentTimeMillis,
          held: (through) => day.heldHeat(code, through),
        },
    stored.length === 0 && (yield* day.booksNotRecorded(code))
  )
})
