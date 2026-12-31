// Cold days in R2 (spec apinrdw/kumora#556, "The move"): a sealed day's
// finished answers, gzipped, in the recorded days bucket (cold-bucket.ts).
// This module holds the move's steps that write a day's answers and mark it
// cold, the read the Worker answers a cold day's GET with (days.ts), and the
// emptied object's answers (`coldDay`).
import { gunzipSync, gzipSync } from "node:zlib"

import {
  BrokerCodesProtocolVersion,
  MINUTE_MS,
  NO_ORDER_NUMBERS,
  StockCode,
  TradeNumber,
  brokerCodesAfter,
  decodeBrokerCodesStatus,
  decodeOrderQueueAnswer,
  encodeBrokerCodesStatus,
  encodeOrderQueueAnswer,
  encodeRecordedBookEvents,
  encodeRecordedOrderFlowEvents,
  ViewerProtocolVersion,
  type OrderQueueResource,
  type OrderQueueSnapshot,
  OrderQueuePrice,
  type RecordedResource,
  type WibDate,
} from "@workspace/relay"
import type { WorkerEnv } from "@workspace/server"
import { Cause, DateTime, Effect, Option, Schema } from "effect"

import {
  answerKey,
  dayKeys,
  notStored,
  putObject,
  sealedAnswer,
  type DayBucket,
} from "./cold-bucket.ts"
import {
  BOOK_INDEX_BYTES,
  chunkRange,
  packBook,
  type StoredBookChunk,
} from "./cold-books.ts"
import {
  TapeProgress,
  coldTapeAnswer,
  writeTapeRun,
  type TapeSource,
} from "./cold-tape.ts"
import { checkedBatch, noStoreAnswer } from "./broker-codes.ts"
import {
  ORDERS_PER_LEVEL,
  snapshotAt,
  type Level,
} from "./order-queue-snapshots.ts"
import { dayValuesResponse, noDayValues } from "./previous-values.ts"
import { dayVolumesResponse, noDayVolumes } from "./volume-baselines.ts"

const Manifest = Schema.Struct({ viewerProtocol: Schema.Int })
const encodeManifest = Schema.encodeEffect(Schema.fromJsonString(Manifest))

// Whether the day recorded book events or order flow events (`bookEvents`
// and `orderFlowEvents` in cold-bucket.ts).
const EventsRecorded = Schema.fromJsonString(
  Schema.Struct({ recorded: Schema.Boolean })
)
const encodeEventsRecorded = Schema.encodeEffect(EventsRecorded)
const decodeEventsRecorded = Schema.decodeUnknownEffect(EventsRecorded)

// What a move writes as answers: the Order queue moves by level instead
// (`writeOrderQueues`), as its answer differs at each replay time.
export type MovedResource = Exclude<RecordedResource, OrderQueueResource>

// The resources the move writes, each once for the day.
const DAY_RESOURCES: ReadonlyArray<MovedResource> = [
  { _tag: "Codes" },
  { _tag: "Gaps" },
]

// Each code's views the move writes, one object per view and code; and
// BookEvents and OrderFlowEvents for each code with an event of that kind.
const CODE_VIEWS = ["Candles", "Sweeps", "SweepBrokers", "Heatmap"] as const

// What a move writes to and tells.
export interface ColdTarget {
  readonly bucket: DayBucket
  // Marks the day cold in the day index; run once the manifest is written.
  readonly markCold: Effect.Effect<void, unknown, WorkerEnv>
}

// Whether a day recorded one kind of event, and the codes with one stored.
interface RecordedEvents {
  readonly recorded: Effect.Effect<boolean>
  readonly codes: Effect.Effect<ReadonlyArray<StockCode>>
}

// What a move reads its day through: the day's own answers
// (recorded-answers.ts), its broker codes status, its values, its book
// events, its tape and its books.
export interface DayToMove {
  readonly answer: (
    resource: MovedResource
  ) => Effect.Effect<Response, unknown, WorkerEnv>
  readonly status: Effect.Effect<Response, unknown>
  // Works out the sweep brokers of at most about `trades` more trades, if
  // any are still to build; whether every one is built (sweep-brokers.ts).
  readonly buildSweepBrokers: (
    trades: number
  ) => Effect.Effect<boolean, unknown>
  // Its answer to the next trading day's ask for its values
  // (previous-values.ts).
  readonly dayValues: Effect.Effect<Response, unknown>
  // Its answer to a later day's ask for its lots by minute
  // (volume-baselines.ts).
  readonly dayVolumes: Effect.Effect<Response, unknown>
  // Whether the day recorded book events, and the codes with one stored;
  // the same of order flow events.
  readonly bookEvents: RecordedEvents
  readonly orderFlowEvents: RecordedEvents
  // Every code with a view to store, ascending.
  readonly codes: Effect.Effect<ReadonlyArray<StockCode>, unknown>
  readonly tape: TapeSource
  // The day's stored book chunks, by code (day-store.ts).
  readonly books: {
    readonly codes: Effect.Effect<ReadonlyArray<StockCode>>
    readonly chunksOf: (
      code: StockCode
    ) => Effect.Effect<ReadonlyArray<StoredBookChunk>>
  }
  // The day's recorded Order queues (order-queue-snapshots.ts): its levels
  // past one, by code then price, and each level's snapshots.
  readonly orderQueues: {
    readonly levels: (
      after: Level | undefined,
      limit: number
    ) => Effect.Effect<ReadonlyArray<Level>>
    readonly snapshotsOf: (
      level: Level
    ) => Effect.Effect<ReadonlyArray<OrderQueueSnapshot>>
  }
}

// Where a move stopped: the step it runs next and, in a step that walks
// codes, the last code it wrote. Kept as a fact of the day (trading-day.ts).
export const MoveProgress = Schema.Union([
  Schema.TaggedStruct("Answers", { after: Schema.optionalKey(StockCode) }),
  Schema.TaggedStruct("Tape", { tape: TapeProgress }),
  Schema.TaggedStruct("Books", { after: Schema.optionalKey(StockCode) }),
  Schema.TaggedStruct("OrderQueues", {
    after: Schema.optionalKey(
      Schema.Struct({ code: StockCode, price: OrderQueuePrice })
    ),
  }),
  Schema.TaggedStruct("Finish", {}),
])
export type MoveProgress = typeof MoveProgress.Type

// Decision: a cold move takes one bounded step per alarm, well under 30 s of CPU
// (apps/dashboard/docs/adr/0067-a-cold-move-takes-one-bounded-step-per-alarm.md)
const BUILT_TRADES_PER_RUN = 100_000
const CODES_PER_RUN = 250
const SEGMENTS_PER_RUN = 50
const BOOKS_PER_RUN = 20
const ORDER_QUEUE_LEVELS_PER_RUN = 100
// A put to R2 from the day's object takes most of a second, so a step
// writes its code views, nearly all of a day's objects, this many at once.
// Each holds its view's JSON and gzipped body until its put ends.
const WRITES_AT_ONCE = 8

// The codes after `after`, at most `limit`, and whether any is left past
// them.
const slice = (
  codes: ReadonlyArray<StockCode>,
  after: StockCode | undefined,
  limit: number
) =>
  Effect.sync(() => {
    const from =
      after === undefined ? codes : codes.filter((code) => code > after)
    return { run: from.slice(0, limit), more: from.length > limit }
  })

// A move's step failed: which step, from where, and what it had put.
class MoveStepFailed extends Schema.TaggedError<MoveStepFailed>()(
  "MoveStepFailed",
  { message: Schema.String, cause: Schema.Defect() }
) {}

// What a step put, for its failure's message.
interface StepTally {
  written: number
  alreadyStored: number
  lastPut: string | undefined
}

// `bucket` for one step, counting its puts into `tally`; when `skipStored`,
// a key the bucket already holds is passed over, a head (Class B) instead of
// a put (Class A).
// Decision: a retried cold move step puts only the objects its failed tries didn't
// (apps/dashboard/docs/adr/0188-a-retried-cold-move-step-puts-only-what-its-failed-tries-didn-t.md)
const stepBucket = (bucket: DayBucket, tally: StepTally, skipStored: boolean) =>
  Effect.sync((): DayBucket => ({
    ...bucket,
    put: (key, body, options) => {
      const write = () =>
        bucket.put(key, body, options).then(() => {
          tally.written += 1
          tally.lastPut = key
        })
      return skipStored
        ? bucket.head(key).then((held) => {
            if (held === null) return write()
            tally.alreadyStored += 1
          })
        : write()
    },
  }))

// The step `progress` names: what its failure calls it, and its run.
const stepAt = (
  step: MoveStep,
  progress: MoveProgress,
  markCold: ColdTarget["markCold"]
) =>
  Effect.sync(
    (): {
      readonly label: string
      readonly run: Effect.Effect<MoveProgress | "Cold", unknown, WorkerEnv>
    } => {
      switch (progress._tag) {
        case "Answers":
          return {
            label: `Answers after ${progress.after ?? "no code"}`,
            run: writeAnswers(step, progress.after),
          }
        case "Tape":
          return {
            label: `Tape after ${progress.tape.segments.length} segments`,
            run: writeTape(step, progress.tape),
          }
        case "Books":
          return {
            label: `Books after ${progress.after ?? "no code"}`,
            run: writeBooks(step, progress.after),
          }
        case "OrderQueues":
          return {
            label:
              progress.after === undefined
                ? "OrderQueues after no level"
                : `OrderQueues after ${progress.after.code} at ${progress.after.price}`,
            run: writeOrderQueues(step, progress.after),
          }
        case "Finish":
          return { label: "Finish", run: finish(step, markCold) }
      }
    }
  )

// One step of a sealed day's move to R2 from `progress`, answering where
// the next starts; "Cold" once the index marked it. The steps: the day's
// answers and each code's views, the tape's blocks and index (cold-tape.ts),
// each code's book (cold-books.ts), each Order queue level's snapshots,
// then `status.json` and
// `day-values.json`, then `manifest.json`, then the index marks the day
// cold. A move that fails partway leaves the day hot. A `retry` (a try of
// this step failed) passes over the keys the bucket holds, except in the
// last step, so `manifest.json` is still written last. A failure names the
// step and what it put. An answer that isn't a 200 (a day with no code
// list) is not written, so the cold read answers it 404.
// Decision: a cold day stores views for each code listed, traded or booked
// (apps/dashboard/docs/adr/0068-cold-views-are-stored-for-each-listed-traded-or-booked-code.md)
export const moveStep = (
  date: WibDate,
  target: ColdTarget,
  day: DayToMove,
  progress: MoveProgress,
  retry: boolean
) =>
  Effect.gen(function* () {
    const tally: StepTally = {
      written: 0,
      alreadyStored: 0,
      lastPut: undefined,
    }
    const bucket = yield* stepBucket(
      target.bucket,
      tally,
      retry && progress._tag !== "Finish"
    )
    const { label, run } = yield* stepAt(
      { date, bucket, day },
      progress,
      target.markCold
    )
    return yield* run.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.fail(
              new MoveStepFailed({
                message: `${label}: ${tally.written} written, ${tally.alreadyStored} already stored, last put ${tally.lastPut ?? "none"}`,
                cause: Cause.squash(cause),
              })
            )
      )
    )
  })

// What each step of a move writes from and to.
interface MoveStep {
  readonly date: WibDate
  readonly bucket: DayBucket
  readonly day: DayToMove
}

// The day's answers on its first run, and the views of the codes after
// `after`. A day whose sweep brokers are still to build has a share of them
// built instead, and stays at `after`.
const writeAnswers = Effect.fnUntraced(function* (
  { date, bucket, day }: MoveStep,
  after: StockCode | undefined
) {
  if (!(yield* day.buildSweepBrokers(BUILT_TRADES_PER_RUN))) {
    const here: MoveProgress =
      after === undefined ? { _tag: "Answers" } : { _tag: "Answers", after }
    return here
  }
  const writeAnswer = Effect.fnUntraced(function* (resource: MovedResource) {
    const key = yield* answerKey(date, resource)
    if (key === undefined) return
    const response = yield* day.answer(resource)
    const { body } = response
    if (body === null) return
    if (response.status !== 200)
      return yield* Effect.promise(() => body.cancel())
    // Gzipped as it streams: only the gzipped bytes are held whole.
    yield* putObject(
      bucket,
      key,
      yield* bytesOf(body.pipeThrough(new CompressionStream("gzip"))),
      "application/json"
    )
  })
  if (after === undefined) {
    for (const resource of DAY_RESOURCES) yield* writeAnswer(resource)
    const keys = yield* dayKeys(date)
    for (const [key, events] of [
      [keys.bookEvents, day.bookEvents],
      [keys.orderFlowEvents, day.orderFlowEvents],
    ] as const)
      yield* putObject(
        bucket,
        key,
        yield* encodeEventsRecorded({ recorded: yield* events.recorded }),
        "application/json"
      )
  }
  const { run, more } = yield* slice(yield* day.codes, after, CODES_PER_RUN)
  // Decision: cold BookEvents and OrderFlowEvents are stored only for codes with one
  // (apps/dashboard/docs/adr/0069-cold-events-are-stored-only-for-codes-with-one.md)
  const withEvents = new Set(yield* day.bookEvents.codes)
  const withFlow = new Set(yield* day.orderFlowEvents.codes)
  // A refused write fails the whole step, so its progress never passes an
  // object left unwritten.
  yield* Effect.forEach(
    run.flatMap((code): ReadonlyArray<MovedResource> => [
      ...CODE_VIEWS.map((_tag) => ({ _tag, code })),
      ...(withEvents.has(code) ? [{ _tag: "BookEvents", code } as const] : []),
      ...(withFlow.has(code)
        ? [{ _tag: "OrderFlowEvents", code } as const]
        : []),
    ]),
    writeAnswer,
    { concurrency: WRITES_AT_ONCE, discard: true }
  )
  const next: MoveProgress = more
    ? { _tag: "Answers", after: run.at(-1)! }
    : { _tag: "Tape", tape: { segments: [] } }
  return next
})

const writeTape = Effect.fnUntraced(function* (
  { date, bucket, day }: MoveStep,
  progress: TapeProgress
) {
  const tape = yield* writeTapeRun(
    { date, bucket, tape: day.tape, segments: SEGMENTS_PER_RUN },
    progress
  )
  const next: MoveProgress =
    tape === undefined ? { _tag: "Books" } : { _tag: "Tape", tape }
  return next
})

// The books of the codes after `after`.
const writeBooks = Effect.fnUntraced(function* (
  { date, bucket, day }: MoveStep,
  after: StockCode | undefined
) {
  const { run, more } = yield* slice(
    yield* day.books.codes,
    after,
    BOOKS_PER_RUN
  )
  for (const code of run)
    yield* putObject(
      bucket,
      (yield* dayKeys(date)).book(code),
      yield* packBook(yield* day.books.chunksOf(code)),
      "application/octet-stream"
    )
  // A day with no Order queue recorded skips their step.
  const next: MoveProgress = more
    ? { _tag: "Books", after: run.at(-1)! }
    : (yield* day.orderQueues.levels(undefined, 1)).length > 0
      ? { _tag: "OrderQueues" }
      : { _tag: "Finish" }
  return next
})

// Each Order queue level's snapshots after `after`, one object a level,
// one encoded snapshot a line: the cold day answers every replay time from
// them as its object did (`coldOrderQueue`).
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const writeOrderQueues = Effect.fnUntraced(function* (
  { date, bucket, day }: MoveStep,
  after: Level | undefined
) {
  const keys = yield* dayKeys(date)
  const run = yield* day.orderQueues.levels(
    after,
    ORDER_QUEUE_LEVELS_PER_RUN + 1
  )
  let written = 0
  let orders = 0
  for (const level of run.slice(0, ORDER_QUEUE_LEVELS_PER_RUN)) {
    // A run also stops after the level that brings it to a full level's
    // orders, so it reads at most two full levels.
    if (orders >= ORDERS_PER_LEVEL) break
    const snapshots = yield* day.orderQueues.snapshotsOf(level)
    // Decision: a recorded Order queue is stored in the route's answer encoding
    // (packages/relay/docs/adr/0033-a-recorded-order-queue-is-stored-in-the-route-s-answer-encoding.md)
    const lines = yield* Effect.forEach(snapshots, (snapshot) =>
      Effect.orDie(encodeOrderQueueAnswer(snapshot))
    )
    yield* putObject(
      bucket,
      keys.orderQueue(level.code, level.price),
      gzipSync(lines.join("\n")),
      "application/jsonl"
    )
    written += 1
    for (const snapshot of snapshots) orders += snapshot.orders.length
  }
  const next: MoveProgress =
    run.length > written
      ? { _tag: "OrderQueues", after: run[written - 1]! }
      : { _tag: "Finish" }
  return next
})

// `status.json` and `day-values.json`, then `manifest.json`, then the
// index's mark.
// Decision: a day's Market Ocean Bubbles values are stored once, at its move
// (apps/dashboard/docs/adr/0070-market-bubbles-values-are-stored-once-at-the-move.md)
const finish = Effect.fnUntraced(function* (
  { date, bucket, day }: MoveStep,
  markCold: ColdTarget["markCold"]
) {
  const keys = yield* dayKeys(date)
  const status = yield* day.status
  yield* putObject(
    bucket,
    keys.status,
    yield* Effect.promise(() => status.text()),
    "application/json"
  )
  const values = yield* day.dayValues
  const valuesText = yield* Effect.promise(() => values.text())
  if (values.status === 200)
    yield* putObject(bucket, keys.dayValues, valuesText, "application/json")
  // Decision: today's volume baselines fold at most 40 recorded days, once a day
  // (packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md)
  const volumes = yield* day.dayVolumes
  const volumesText = yield* Effect.promise(() => volumes.text())
  if (volumes.status === 200)
    yield* putObject(bucket, keys.dayVolumes, volumesText, "application/json")
  yield* putObject(
    bucket,
    keys.manifest,
    yield* encodeManifest({ viewerProtocol: ViewerProtocolVersion }),
    "application/json"
  )
  yield* markCold
  return "Cold" as const
})

const bytesOf = (body: ReadableStream) =>
  Effect.promise(() =>
    new Response(body).arrayBuffer().then((bytes) => new Uint8Array(bytes))
  )

// A code's stored chunk for the minute holding `minute`, or the latest
// before it: the object's index, then that chunk's range. Not recorded when
// the code has no book, or none yet at that minute.
const coldBook = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate,
  code: StockCode,
  minute: number
) {
  const key = (yield* dayKeys(date)).book(code)
  const head = yield* Effect.promise(() =>
    bucket.get(key, { range: { offset: 0, length: BOOK_INDEX_BYTES } })
  )
  if (head === null) return yield* notStored
  const range = yield* chunkRange(
    yield* bytesOf(head.body),
    Math.floor(minute / MINUTE_MS) * MINUTE_MS
  )
  if (range === undefined) return yield* notStored
  const chunk = yield* Effect.promise(() => bucket.get(key, { range }))
  return chunk === null
    ? yield* notStored
    : yield* sealedAnswer(chunk.body, "gzip")
})

// A level's answer at a replay time from its stored snapshots, as its day
// answered it: none stored is a level nobody fetched, Not recorded at every
// time. Without a replay time it is a live fetch, which a cold day never
// answers.
// Decision: a day records only the Order queues viewers fetch
// (apps/dashboard/docs/adr/0178-a-day-records-only-the-order-queues-viewers-fetch.md)
const coldOrderQueue = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate,
  resource: OrderQueueResource
) {
  if (resource.at === undefined) return yield* notStored
  const key = (yield* dayKeys(date)).orderQueue(resource.code, resource.price)
  const stored = yield* Effect.promise(() => bucket.get(key))
  const lines =
    stored === null
      ? []
      : new TextDecoder()
          .decode(gunzipSync(yield* bytesOf(stored.body)))
          .split("\n")
          .filter((line) => line !== "")
  const snapshots: Array<OrderQueueSnapshot> = []
  for (const line of lines) {
    const snapshot = yield* decodeOrderQueueAnswer(line)
    if (snapshot._tag === "Recorded") snapshots.push(snapshot)
  }
  return yield* sealedAnswer(
    yield* encodeOrderQueueAnswer(yield* snapshotAt(snapshots, resource.at)),
    "plain"
  )
}, Effect.orDie)

// A cold day's answer to `resource` from R2; none for a resource still
// answered by the day's object.
export const coldAnswer = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate,
  resource: RecordedResource
) {
  if (resource._tag === "Book")
    return yield* coldBook(
      bucket,
      date,
      resource.code,
      DateTime.toEpochMillis(resource.minute)
    )
  if (resource._tag === "OrderQueue")
    return yield* coldOrderQueue(bucket, date, resource)
  if (resource._tag === "Tape" || resource._tag === "BrokerCodes")
    return (yield* coldTapeAnswer(bucket, date, resource)) ?? (yield* notStored)
  const key = yield* answerKey(date, resource)
  if (key === undefined) return undefined
  const stored = yield* Effect.promise(() => bucket.get(key))
  if (stored !== null) return yield* sealedAnswer(stored.body, "gzip")
  return resource._tag === "BookEvents" || resource._tag === "OrderFlowEvents"
    ? yield* noEvents(bucket, date, resource)
    : yield* notStored
})

// A code's BookEvents or OrderFlowEvents answer when it stored none: no
// events, recorded as the day stored. A day that stored no OrderFlowEvents
// marker moved before order flow events, so it answers them not recorded;
// one with no BookEvents marker answers 404.
const noEvents = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate,
  resource: Extract<
    RecordedResource,
    { readonly _tag: "BookEvents" | "OrderFlowEvents" }
  >
) {
  const keys = yield* dayKeys(date)
  const key =
    resource._tag === "BookEvents" ? keys.bookEvents : keys.orderFlowEvents
  const stored = yield* Effect.promise(() => bucket.get(key))
  if (stored === null && resource._tag === "BookEvents") return yield* notStored
  const { recorded } =
    stored === null
      ? { recorded: false }
      : yield* decodeEventsRecorded(
          yield* Effect.promise(() => new Response(stored.body).text())
        )
  const answer = { code: resource.code, recorded, events: [] }
  return yield* sealedAnswer(
    resource._tag === "BookEvents"
      ? yield* encodeRecordedBookEvents(answer)
      : yield* encodeRecordedOrderFlowEvents(answer),
    "plain"
  )
}, Effect.orDie)

// A cold day's answer to the next trading day's ask for its values, as its
// object answered it before the move; 404 for a day moved before its values
// were stored, as a day the relay didn't seal.
export const coldDayValues = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate
) {
  const { dayValues: key } = yield* dayKeys(date)
  const stored = yield* Effect.promise(() => bucket.get(key))
  return yield* stored === null ? noDayValues : dayValuesResponse(stored.body)
})

// A cold day's answer to a later day's ask for its lots by minute; 404 for
// a day moved before they were stored and not backfilled since
// (day-volumes-backfill.ts), which a baseline skips with a warning.
const coldDayVolumes = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate
) {
  const { dayVolumes: key } = yield* dayKeys(date)
  const stored = yield* Effect.promise(() => bucket.get(key))
  return yield* stored === null ? noDayVolumes : dayVolumesResponse(stored.body)
})

// A stored final status's text as this protocol's status reads it.
// Decision: a status stored at protocol 4 answers with zero order number counts
// (apps/dashboard/docs/adr/0071-a-status-stored-at-protocol-4-answers-zero-order-counts.md)
const decodeStoredStatus = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
)
const currentStatusText = (text: string) =>
  Effect.map(decodeStoredStatus(text), (stored) =>
    JSON.stringify({
      orderNumbers: NO_ORDER_NUMBERS,
      ...stored,
      version: BrokerCodesProtocolVersion,
    })
  )

// The broker codes status a cold day's status GET answers: the stored final
// status, its missing ranges listed past `after` as the hot status lists
// them. None when the move stored none.
// Decision: a status lists at most 1,000 missing ranges; walks page with after
// (packages/relay/docs/adr/0011-a-broker-codes-status-lists-at-most-1-000-missing-ranges.md)
const storedStatus = Effect.fnUntraced(function* (
  bucket: DayBucket,
  date: WibDate,
  after: number
) {
  const { status: key } = yield* dayKeys(date)
  const stored = yield* Effect.promise(() => bucket.get(key))
  if (stored === null) return undefined
  const status = yield* decodeBrokerCodesStatus(
    yield* currentStatusText(
      yield* Effect.promise(() => new Response(stored.body).text())
    )
  )
  return {
    ...status,
    missing: status.missing.flatMap(([first, last]) =>
      Number(last) > after
        ? [
            [
              Number(first) > after
                ? first
                : TradeNumber.make(String(after + 1)),
              last,
            ] as const,
          ]
        : []
    ),
  }
}, Effect.orDie)

// A broker codes batch of a day whose move's first step ran: checked as
// any, then answered as taken while nothing is written.
export const takenUnwritten = Effect.fnUntraced(function* (
  text: string,
  date: WibDate
) {
  const batch = yield* checkedBatch(text, date)
  return batch instanceof Response ? batch : yield* noStoreAnswer(200)
})

// A cold day's object, emptied once its move marked it cold: it answers
// recorded day GETs from R2, a broker codes batch as taken while writing
// nothing, the status GET from the final status the move stored, and the
// next trading day's ask for its values from the values the move stored
// (404 for a day moved before they were).
// Decision: an emptied object answers a cold day from R2 itself
// (apps/dashboard/docs/adr/0072-an-emptied-object-answers-cold-days-from-r2.md)
export const coldDay = (
  date: WibDate,
  bucket: Effect.Effect<DayBucket, never, WorkerEnv>
) => ({
  recorded: Effect.fnUntraced(function* (resource: RecordedResource) {
    const answer = yield* coldAnswer(yield* bucket, date, resource)
    return answer ?? (yield* notStored)
  }),
  post: (text: string) => takenUnwritten(text, date),
  dayValues: Effect.flatMap(bucket, (days) => coldDayValues(days, date)),
  dayVolumes: Effect.flatMap(bucket, (days) => coldDayVolumes(days, date)),
  status: Effect.fnUntraced(function* (search: URLSearchParams) {
    const after = yield* brokerCodesAfter(search)
    if (Option.isNone(after)) return yield* noStoreAnswer(400, "Bad after")
    const status = yield* storedStatus(yield* bucket, date, after.value)
    if (status === undefined) return yield* notStored
    return yield* noStoreAnswer(
      200,
      yield* Effect.orDie(encodeBrokerCodesStatus(status)),
      { "Content-Type": "application/json" }
    )
  }),
})

export type ColdDay = ReturnType<typeof coldDay>
