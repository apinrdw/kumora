// Investor Tides' derivation and read at their bound (CODING_STANDARDS.md,
// "Bounded memory on a Worker"), for each kind: 21 parsed days at the
// above-5% parse's caps, 50 stocks of 160 blocks a day, renamed every other
// day so each day has the most lines a day can have (renameEveryOtherDay);
// and 21 parsed months at the above-1% parse's caps, 50 stocks of 300
// holders a month, renamed every other month (seedAbove1AtCap).
import { assert, describe, it } from "@effect/vitest"
import { WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { ROWS_SHOWN } from "@/components/k/bounded-rows"
import { Month, TREND_PERIODS } from "@/domain/holdings"
import { deriveMoveMonth } from "@/server/holdings/above-1-moves"
import { deriveMoveDay } from "@/server/holdings/above-5-moves"
import { investorTidesRead } from "@/server/holdings/investor-tides"

import { memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { retainedHeap } from "../../support/retained-heap.ts"
import {
  ABOVE_1_MONTH_ROWS,
  monthsOf,
  seedAbove1AtCap,
} from "./above-1-at-cap.ts"
import {
  ABOVE_5_DAY_ROWS,
  datesOf,
  renameEveryOtherDay,
  seedAbove5AtCap,
} from "./above-5-at-cap.ts"
import { bundled, inBoundedHeap } from "./bounded-heap.ts"
import { memoryHoldingsDb, MIGRATIONS } from "./memory-holdings-db.ts"

// Decision: Holder moves are derived at parse time
// (apps/dashboard/docs/adr/0134-holder-moves-are-derived-at-parse-time.md)
//
// The worker's whole heap: about 25 MiB is its own (its modules and the
// seeded memory D1), and deriving takes the rest. A day fit 64 MiB, not 56,
// and a month 72, not 64, on Node 26; on CI's Node 24 a month needed 80.
const DERIVE_HEAP_MIB = 80
const READ_HEAP_MIB = 32
// A month at the caps has twice a day's lines; it read in 39.5 MiB on 25 Nov
// 2026.
const MONTH_READ_HEAP_MIB = 48

const DATES = datesOf(TREND_PERIODS + 1)
const STOCKS = Array.from(
  { length: 50 },
  (_, at) => `S${String(at).padStart(3, "0")}`
)
const BLOCKS = ABOVE_5_DAY_ROWS / STOCKS.length
const LINES = 2 * ABOVE_5_DAY_ROWS

const MONTHS = monthsOf(TREND_PERIODS + 1)
const HOLDERS = ABOVE_1_MONTH_ROWS / STOCKS.length
const MONTH_LINES = 2 * ABOVE_1_MONTH_ROWS

// What deriving a kind's newest period posts (derive-worker.ts), derived in
// a worker thread whose heap stops at DERIVE_HEAP_MIB.
const deriveInBoundedHeap = (
  kind: "daily" | "monthly",
  dates: ReadonlyArray<string>,
  holders: number
) =>
  inBoundedHeap(
    new URL("./derive-worker.ts", import.meta.url),
    { kind, migrations: MIGRATIONS, dates, stocks: STOCKS, holders },
    DERIVE_HEAP_MIB
  )

describe("Investor Tides' Daily derivation and read", () => {
  it.effect(
    "derive a day at the parse's caps in 80 MiB of heap",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* deriveInBoundedHeap("daily", DATES, BLOCKS),
          `Derived ${LINES} lines`
        )
      }),
    { timeout: 300_000 }
  )

  it.effect(
    "read a day at the parse's caps in 32 MiB",
    () =>
      Effect.gen(function* () {
        const db = memoryHoldingsDb()
        seedAbove5AtCap(db, DATES, STOCKS, BLOCKS)
        renameEveryOtherDay(db, DATES)
        const day = WibDate.make(DATES.at(-1) ?? "")
        yield* deriveMoveDay(day).pipe(
          Effect.provide(Layer.merge(db.layer, memoryArchiveDb().layer))
        )
        db.statements.length = 0
        const before = yield* retainedHeap
        const read = yield* investorTidesRead({ kind: "daily", day }).pipe(
          Effect.provide(
            Layer.mergeAll(
              db.layer,
              memoryBrokerTotalsDb().layer,
              memoryArchiveDb().layer
            )
          )
        )
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.strictEqual(read.lines.length, LINES)
        assert.isBelow(
          retained,
          READ_HEAP_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 300_000 }
  )
})

describe("Investor Tides' Monthly derivation and read", () => {
  it.effect(
    "derive a month at the parse's caps in 80 MiB of heap",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* deriveInBoundedHeap("monthly", MONTHS, HOLDERS),
          `Derived ${MONTH_LINES} lines`
        )
      }),
    { timeout: 300_000 }
  )

  it.effect(
    "read a month at the parse's caps in 48 MiB",
    () =>
      Effect.gen(function* () {
        const db = memoryHoldingsDb()
        seedAbove1AtCap(db, MONTHS, STOCKS, HOLDERS)
        const month = WibDate.make(MONTHS.at(-1) ?? "")
        yield* deriveMoveMonth(month).pipe(
          Effect.provide(Layer.merge(db.layer, memoryArchiveDb().layer))
        )
        db.statements.length = 0
        const before = yield* retainedHeap
        const read = yield* investorTidesRead({
          kind: "monthly",
          month: Month.make(month.slice(0, 7)),
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              db.layer,
              memoryBrokerTotalsDb().layer,
              memoryArchiveDb().layer
            )
          )
        )
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.strictEqual(read.lines.length, MONTH_LINES)
        assert.isBelow(
          retained,
          MONTH_READ_HEAP_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 300_000 }
  )
})

// The whole heap of a worker that holds a period's lines as the read gives
// them and renders the page from them (investor-tides-page-worker.tsx): about
// 30 MiB is its own, React and the router with it. A day's lines fit 64 MiB
// and a month's 88, the month's not always 84, on 25 Nov 2026; a worker
// thread's limit isn't exact, so the bound leaves room.
const PAGE_HEAP_MIB = 96

// What the Investor Tides page of `lines` lines of `kind` shows: the moves its
// headline counts and the table rows rendered.
const pageWorker = bundled(
  new URL("./investor-tides-page-worker.tsx", import.meta.url)
)
const pageInBoundedHeap = (kind: "daily" | "monthly", lines: number) =>
  Effect.flatMap(pageWorker, (worker) =>
    inBoundedHeap(worker, { kind, lines }, PAGE_HEAP_MIB)
  )

// The server renders the table's header, the first stock's line and the
// first ROWS_SHOWN of the period's lines (BoundedRows): every line here is
// the first stock's (the worker's stocks are 50, and a stock's lines come
// together). Rendered whole, a period at the caps did not fit the bound.
describe("the Investor Tides page's render", () => {
  it.effect(
    "shows a day at the parse's caps in 96 MiB of heap",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* pageInBoundedHeap("daily", LINES),
          `${LINES} holder moves; ${2 + ROWS_SHOWN} rows`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "shows a month at the parse's caps in 96 MiB of heap",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* pageInBoundedHeap("monthly", MONTH_LINES),
          `${MONTH_LINES} holder moves; ${2 + ROWS_SHOWN} rows`
        )
      }),
    { timeout: 120_000 }
  )
})
