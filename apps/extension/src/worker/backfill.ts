// Backfill: the trade numbers a trading-day object asked for, fetched from
// Stockbit's REST running-trade tape (spec apinrdw/kumora#138, "Backfill"), by
// trade-number cursor. What it leaves stays missing. Pages go up raw: the
// Worker decodes them and keeps the rows it lacks.
//
// Decision: Ajaib's live trades enter only after 5 s without Stockbit's
// (apps/dashboard/docs/adr/0205-ajaib-s-live-trades-stand-by-for-stockbit-s.md)
import {
  IngestProtocolVersion,
  TradeNumber,
  TradeNumberValue,
  tradeNumberValue,
  type IngestDown,
  type IngestUp,
} from "@workspace/relay"
import { DateTime, Effect, Option, Schema } from "effect"

import type { RequestingTab } from "./pacer.ts"
import type { TargetName } from "./settings.ts"
import { RUNNING_TRADE_URL, bearerFetch } from "./stockbit.ts"

// Backfill makes about one REST call a second, the pace
// apinrdw/kumora#61 set. It calls through the site's pacer (pacer.ts), which
// caps the site at 3/s, starts backfill's calls before a walk's, and stops
// the site when it throttles.
const CALL_INTERVAL = "1 second"

// Stockbit's REST tape answers at most 100 rows a call. Gaps this close
// share a call, so they are fetched as one range.
const STOCKBIT_PAGE = 100n

// A range to fetch and who asked for it.
interface Job {
  readonly from: TradeNumberValue
  readonly to: TradeNumberValue
  readonly targets: ReadonlySet<TargetName>
  // The page before this number comes next.
  readonly cursor: TradeNumberValue
  // The numbers in the range the pages so far carried.
  readonly covered: ReadonlySet<TradeNumberValue>
}

const StockbitNumbers = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.Struct({
      running_trade: Schema.Array(
        Schema.Struct({
          trade_number: TradeNumber,
        })
      ),
    }),
  })
)
const decodeStockbit = Schema.decodeUnknownOption(StockbitNumbers)

// The trade numbers on one page. None when the body isn't a page.
const numbersOn = Effect.fnUntraced(function* (body: string) {
  const page = decodeStockbit(body)
  if (Option.isNone(page)) return Option.none()
  return Option.some(
    yield* Effect.forEach(page.value.data.running_trade, (row) =>
      tradeNumberValue(row.trade_number)
    )
  )
})

const fresh = Effect.fnUntraced(function* (
  range: Pick<Job, "from" | "to" | "targets">
) {
  const job: Job = {
    ...range,
    cursor: TradeNumberValue.make(range.to + 1n),
    covered: new Set(),
  }
  return job
})

// Whether some number in the job's range is on no page yet.
const lacksSome = (job: Job) =>
  Effect.sync(() => BigInt(job.covered.size) < job.to - job.from + 1n)

// Adds a range to the queue, merged into the queued ones a call could cover
// with it, whichever target asked: every page goes to every target.
const enqueue = Effect.fnUntraced(function* (
  queue: ReadonlyArray<Job>,
  job: Job
) {
  const sharesACall = (held: Job) =>
    held.from <= job.to + STOCKBIT_PAGE && job.from <= held.to + STOCKBIT_PAGE
  const merged = queue.filter(sharesACall)
  const kept = queue.filter((held) => !sharesACall(held))
  const all = [...merged, job]
  kept.push(
    yield* fresh({
      from: all.reduce(
        (min, each) => (each.from < min ? each.from : min),
        job.from
      ),
      to: all.reduce((max, each) => (each.to > max ? each.to : max), job.to),
      targets: new Set(all.flatMap((each) => [...each.targets])),
    })
  )
  return kept
})

// Production's ranges are fetched first; a range only the extra
// target asked for waits for a spare call. See apinrdw/kumora#134.
const takeNext = Effect.fnUntraced(function* (queue: Array<Job>) {
  const job = queue.find((each) => each.targets.has("production")) ?? queue[0]
  if (job !== undefined) queue.splice(queue.indexOf(job), 1)
  return job
})

export const makeBackfill = Effect.fnUntraced(function* (options: {
  readonly stockbit: RequestingTab
  readonly publish: (message: IngestUp) => Effect.Effect<unknown>
}) {
  let queue: Array<Job> = []

  // A target's object asked for a range.
  const request = Effect.fnUntraced(function* (
    target: TargetName,
    message: Extract<IngestDown, { _tag: "Backfill" }>
  ) {
    const from = yield* tradeNumberValue(message.from)
    const to = yield* tradeNumberValue(message.to)
    if (to < from) return
    queue = yield* enqueue(
      queue,
      yield* fresh({ from, to, targets: new Set([target]) })
    )
  })

  const send = Effect.fnUntraced(function* (job: Job, body: string) {
    yield* options.publish({
      _tag: "BackfillPage",
      protocolVersion: IngestProtocolVersion,
      feed: "Stockbit",
      receivedAt: yield* DateTime.now,
      from: TradeNumber.make(job.from.toString()),
      to: TradeNumber.make(job.to.toString()),
      body,
    })
  })

  // The job after one page: done, or paged on from the page's oldest number.
  const after = Effect.fnUntraced(function* (
    job: Job,
    numbers: ReadonlyArray<TradeNumberValue>
  ) {
    const covered = new Set(job.covered)
    for (const number of numbers)
      if (number >= job.from && number <= job.to) covered.add(number)
    const oldest = numbers.reduce(
      (min, number) => (number < min ? number : min),
      job.cursor
    )
    return { ...job, covered, cursor: oldest }
  })

  // One call: the page before the job's cursor, newest first. A range a
  // call fails for is dropped.
  const call = Effect.gen(function* () {
    const job = yield* takeNext(queue)
    if (job === undefined) return
    const url = `${RUNNING_TRADE_URL}?sort=DESC&order_by=RUNNING_TRADE_ORDER_BY_TIME&limit=${STOCKBIT_PAGE}&trade_number=${job.cursor}`
    const answer = yield* bearerFetch(options.stockbit, url)
    if (Option.isNone(answer) || answer.value.status !== 200) return
    const { body } = answer.value
    const numbers = yield* numbersOn(body)
    if (Option.isNone(numbers)) return
    yield* send(job, body)
    const next = yield* after(job, numbers.value)
    const progressed = next.cursor < job.cursor
    if (progressed && next.cursor > job.from && (yield* lacksSome(next)))
      queue.unshift(next)
  })

  // At most one call per interval, forever.
  const run = Effect.forever(
    Effect.andThen(
      Effect.catchCause(call, (cause) =>
        Effect.logError("Backfill call failed", cause)
      ),
      Effect.sleep(CALL_INTERVAL)
    )
  )

  return { request, run }
})
