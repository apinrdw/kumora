// Investor Harbor's read at its bound (CODING_STANDARDS.md, "Bounded memory
// on a Worker"): a focus has no cap, so a nominee holding a block of every
// stock, or a custodian of every account, reads one whole day and one whole
// month, each at its parse's cap (ADR 0045), and every stored line of them.
import { assert, describe, it } from "@effect/vitest"
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer, Schema } from "effect"

import { CustodianId, HolderKey } from "@/domain/holdings"
import { investorHarborView } from "@/lib/investor-harbor"
import { BrokerTotalsDb } from "@/server/broker-totals/db"
import type { Statement } from "@/server/d1"
import { HoldingsDb } from "@/server/holdings/db"
import { holderKey } from "@/server/holdings/holder-key"
import {
  MAX_OWNER_ROWS,
  MAX_TEXT_LENGTH,
} from "@/server/holdings/register-report"
import { investorHarborRead } from "@/server/holdings/investor-harbor"
import { investorHarborSearchList } from "@/server/holdings/investor-harbor-search-list"

import { retainedHeap } from "../../support/retained-heap.ts"
import { memoryBrokerTotalsDb } from "../broker-totals/memory-broker-totals-db.ts"
import { seedAbove1AtCap } from "./above-1-at-cap.ts"
import { ABOVE_5_DAY_ROWS, seedAbove5AtCap } from "./above-5-at-cap.ts"
import {
  memoryHoldingsDb,
  type MemoryHoldingsDb,
} from "./memory-holdings-db.ts"

// Decision: a stock's holders are read from its newest periods that fit a
// row budget (apps/dashboard/docs/adr/0133-a-stocks-holders-are-read-from-its-newest-periods-that-fit-a-row-budget.md)
//
// The holder focus retained 32.3 MiB on 27 Nov 2026, its 20,005 nodes,
// 8,000 custodian links and its side panel's hop beyond with it, and
// 19.8 MiB holding every block of the day and the day before; the
// custodian focus 14.0 MiB (15.3 on 3 Dec 2026, with its stocks' closes),
// and 9.0 MiB with 7,999 Off list holdings; the
// stock focus 3.0 MiB, and 7.9 MiB with 80,000 stored leavings. In every
// case no statement returns more rows than its budget.
const HEAP_LIMIT_MIB = 40

// The most stocks a report lists (ADR 0045), each with the day's blocks
// and the month's rows shared out: 8,000 blocks and 14,000 rows.
const STOCKS = Array.from(
  { length: 2_000 },
  (_, at) => `S${String(at).padStart(4, "0")}`
)
const BLOCKS = ABOVE_5_DAY_ROWS / STOCKS.length
const MONTH_HOLDERS = 7
const DAY = "2026-01-05"
// The trading day before DAY.
const PREV = "2026-01-02"
const MONTH = "2025-12-31"
const HUB = "HUB NOMINEE"
const HUB_CUSTODIAN = "PT HUB CUSTODIAN"
// The month holders of a stock whose keys each left the above-5% list
// 4,000 times since (codex review of apinrdw/kumora#741, round 6).
const CROSSING_HOLDERS = 20
const LEAVINGS_PER_KEY = 4_000
// A stock's former holders after years of churn (codex review of
// apinrdw/kumora#741: 80,000 retained about 119 MiB unbounded).
const CHURNED = 80_000

// A day and a month at the caps, the first block and row of every stock
// the hub's, and a stored line for every block and row.
const hub = (days: ReadonlyArray<string> = [DAY]) => {
  const db = memoryHoldingsDb()
  seedAbove5AtCap(db, days, STOCKS, BLOCKS)
  seedAbove1AtCap(db, [MONTH], STOCKS, MONTH_HOLDERS)
  const { database } = db
  database
    .prepare(
      `UPDATE above_5_holder SET holder_key = ?
        WHERE holder_key LIKE 'HOLDER ' || stock_code || ' 0X%'`
    )
    .run(HUB)
  database
    .prepare("UPDATE above_1_holding SET holder_key = ? WHERE seq = 1")
    .run(HUB)
  database.exec(`INSERT INTO above_5_move
    SELECT data_date, stock_code, holder_key || '#1', issuer_name,
      holder_name, '[]', NULL, 'up', '[]', 1, 500, 501, 1, '[]', NULL
    FROM above_5_holder`)
  database.exec(`INSERT INTO above_1_move
    SELECT data_date, stock_code, holder_key || '#' || seq, issuer_name,
      investor_name, '[]', NULL, 'up', '[]', 1, 100, 101, 1, '[]', NULL
    FROM above_1_holding`)
  return db
}

const isBudgeted = Schema.is(
  Schema.Struct({ sql: Schema.String, rows: Schema.Number })
)

// A built DAY of a candle of every stock of STOCKS, and of as many codes
// again past a day's rows at the cap: no parse caps a day's candles.
const closes = () => {
  const db = memoryBrokerTotalsDb()
  const candle = db.database.prepare(
    "INSERT INTO candles VALUES (?, ?, 1, 1, 1, 1000, 1, 1, 1)"
  )
  db.database.exec("BEGIN")
  for (const code of STOCKS) candle.run(code, DAY)
  for (let at = 0; at < ABOVE_5_DAY_ROWS; at++) candle.run(`T${at}`, DAY)
  db.database.exec("COMMIT")
  db.database
    .prepare("INSERT INTO built_days VALUES (?, 1, '2026-01-05T10:00:00Z', 0)")
    .run(DAY)
  return db
}

type Rows = ReadonlyArray<ReadonlyArray<Record<string, unknown>>>

// `db` with every stock's close of DAY, and each statement it ran that has
// no row budget or returned more rows than it (`Budgeted` in
// investor-harbor-schema.ts), by its SQL's end.
const budgeted = (db: MemoryHoldingsDb) => {
  const over: Array<string> = []
  const check = (statements: ReadonlyArray<Statement>, rows: Rows) =>
    Effect.sync(() => {
      statements.forEach((statement, at) => {
        const returned = rows[at]?.length ?? 0
        const budget = isBudgeted(statement) ? statement.rows : undefined
        if (budget === undefined || returned > budget)
          over.push(
            `…${statement.sql.replaceAll(/\s+/g, " ").slice(-60)}: ${returned} rows, budget ${budget ?? "none"}`
          )
      })
    })
  const holdings = Layer.effect(
    HoldingsDb,
    Effect.gen(function* () {
      const inner = yield* HoldingsDb
      return HoldingsDb.of({
        batch: (statements) =>
          Effect.tap(inner.batch(statements), (rows) =>
            check(statements, rows)
          ),
      })
    })
  ).pipe(Layer.provide(db.layer))
  const totals = Layer.effect(
    BrokerTotalsDb,
    Effect.gen(function* () {
      const inner = yield* BrokerTotalsDb
      return BrokerTotalsDb.of({
        batch: (statements) =>
          Effect.tap(inner.batch(statements), ({ rows }) =>
            check(statements, rows)
          ),
      })
    })
  ).pipe(Layer.provide(closes().layer))
  return { over, layer: Layer.merge(holdings, totals) }
}

// How long `read` took, in seconds.
const timed = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const start = performance.now()
    const value = yield* read
    return { value, seconds: (performance.now() - start) / 1000 }
  })

describe("Investor Harbor's read of a hub", () => {
  it.effect(
    "focuses a holder of every stock at the parse's caps, in 40 MiB",
    () =>
      Effect.gen(function* () {
        const { over, layer } = budgeted(hub())
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: { kind: "holder", key: HolderKey.make(HUB) },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // Every stock, in the 5% band, and every other block and row.
        assert.strictEqual(read.links.length, STOCKS.length)
        assert.strictEqual(read.closes.length, STOCKS.length)
        assert.strictEqual(
          read.hops.length,
          STOCKS.length * (BLOCKS - 1 + MONTH_HOLDERS - 1)
        )
        // And the custodians of the day's accounts.
        assert.strictEqual(
          view.focus?.graph.nodes.length,
          1 + 2_000 + 18_000 + BLOCKS
        )
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a holder of every block on the day and the day before, in 40 MiB",
    () =>
      Effect.gen(function* () {
        // Every block of both days at the cap the hub's: each stock's key
        // of several blocks reads the day before's blocks and accounts,
        // a day's at the cap (codex review of apinrdw/kumora#741, round 7).
        const db = hub([PREV, DAY])
        db.database.prepare("UPDATE above_5_holder SET holder_key = ?").run(HUB)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: { kind: "holder", key: HolderKey.make(HUB) },
          day: undefined,
        }).pipe(Effect.provide(layer))
        yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.strictEqual(read.links.length, STOCKS.length)
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "lists the Day's holder moves of every block of the day and the day before, in 40 MiB",
    () =>
      Effect.gen(function* () {
        // Each block of the day moved, and each of the day before left: the
        // day before's holders are others, and each block is keyed as its
        // name is, so each of the day's moves as its line says and no
        // leaving is a holder still listed.
        const db = hub([PREV, DAY])
        db.database
          .prepare(
            `UPDATE above_5_holder
            SET holder_name = substr(holder_name, 1, 252) || ' OLD'
            WHERE data_date = ?`
          )
          .run(PREV)
        const rekey = db.database.prepare(
          `UPDATE above_5_holder SET holder_key = ?
          WHERE data_date = ? AND stock_code = ? AND no = ?`
        )
        db.database.exec("BEGIN")
        for (const block of db.database
          .prepare(
            "SELECT data_date, stock_code, no, holder_name FROM above_5_holder"
          )
          .all())
          rekey.run(
            Effect.runSync(holderKey(String(block["holder_name"]))),
            block["data_date"],
            block["stock_code"],
            block["no"]
          )
        db.database.exec("COMMIT")
        db.database
          .prepare(
            `INSERT INTO above_5_move
            SELECT ?, stock_code, 'LEFT ' || no || '#1',
              issuer_name, holder_name, '[]', NULL, 'off list', '[]',
              -scripless, percentage_hundredths, NULL, NULL, '[]', NULL
            FROM above_5_holder WHERE data_date = ?`
          )
          .run(DAY, PREV)
        db.database
          .prepare("INSERT INTO above_5_move_day VALUES (?, ?, '')")
          .run(DAY, PREV)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: undefined,
          day: undefined,
        }).pipe(Effect.provide(layer))
        yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.strictEqual(read.dayHolderMoves.length, 2 * ABOVE_5_DAY_ROWS)
        assert.isTrue(
          read.dayHolderMoves.every(
            ({ valueChange }) => valueChange !== undefined
          )
        )
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a custodian of every account at the parse's caps, in 40 MiB",
    () =>
      Effect.gen(function* () {
        const db = hub()
        db.database
          .prepare("UPDATE above_5_account SET custodian = ?")
          .run(HUB_CUSTODIAN)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: {
            kind: "custodian",
            id: CustodianId.make("NAME:CUSTODIAN HUB"),
          },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // Every block of the day, through it, and every stock's close.
        assert.strictEqual(read.links.length, ABOVE_5_DAY_ROWS)
        assert.strictEqual(read.custodians.length, ABOVE_5_DAY_ROWS)
        assert.strictEqual(read.closes.length, STOCKS.length)
        // It, the hub and every other block's holder, and every stock.
        assert.strictEqual(
          view.focus?.graph.nodes.length,
          1 + 1 + (ABOVE_5_DAY_ROWS - STOCKS.length) + STOCKS.length
        )
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a custodian that held every account the day before, in 40 MiB",
    () =>
      Effect.gen(function* () {
        const db = hub([PREV, DAY])
        db.database
          .prepare(
            "UPDATE above_5_account SET custodian = ? WHERE data_date = ?"
          )
          .run(HUB_CUSTODIAN, PREV)
        // Still holding one block through it.
        db.database
          .prepare(
            "UPDATE above_5_account SET custodian = ? WHERE data_date = ? AND no = 1"
          )
          .run(HUB_CUSTODIAN, DAY)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: {
            kind: "custodian",
            id: CustodianId.make("NAME:CUSTODIAN HUB"),
          },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // Every block of the day before, a day's at the cap, but the one
        // still held through it.
        assert.strictEqual(read.links.length, 1)
        assert.strictEqual(read.offList.length, ABOVE_5_DAY_ROWS - 1)
        assert.strictEqual(view.focus?.offList.length, ABOVE_5_DAY_ROWS - 1)
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a stock with years of churned holders, in 40 MiB",
    () =>
      Effect.gen(function* () {
        const db = hub()
        // A holder off the list each day across years: every stored
        // leaving the Off list could read, ten times its budget.
        db.database.exec(`WITH RECURSIVE n(at) AS (
            SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < ${CHURNED}
          )
          INSERT INTO above_5_move
          SELECT date('2020-01-01', '+' || (at % 1500) || ' days'), 'S0000',
            'FORMER HOLDER ' || at || '#1', 'ISSUER S0000',
            'FORMER HOLDER ' || at, '[]', NULL, 'off list', '[]', NULL, 600,
            NULL, NULL, '[]', NULL
          FROM n`)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: { kind: "stock", code: StockCode.make("S0000") },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // The newest whole days' leavings that fit a day's accounts at the
        // cap: 150 days of 53.
        assert.strictEqual(read.offList.length, 7_950)
        assert.strictEqual(view.focus?.offList.length, 7_950)
        assert.isTrue(view.focus?.offListCut)
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a stock whose holder holds every stock, in 40 MiB",
    () =>
      Effect.gen(function* () {
        const db = hub()
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: { kind: "stock", code: StockCode.make("S0000") },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // The hub's 1,999 other stocks, a link each.
        assert.strictEqual(read.hops.length, STOCKS.length - 1)
        assert.strictEqual(
          view.focus?.graph.nodes.filter(({ kind }) => kind === "stock").length,
          STOCKS.length
        )
        assert.deepStrictEqual(over, [])
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "focuses a stock of a day's holders and a register report at their caps, in 40 MiB",
    () =>
      Effect.gen(function* () {
        // A report a month for 80 years, each at the table's cap: every row
        // of the newest, and no other's.
        const db = memoryHoldingsDb()
        seedAbove5AtCap(db, [DAY], ["S0000"], ABOVE_5_DAY_ROWS)
        db.database.exec(`WITH RECURSIVE n(at) AS (
            SELECT 0 UNION ALL SELECT at + 1 FROM n WHERE at < 960
          )
          INSERT INTO register_report
          SELECT 'report' || at, 'S0000',
            strftime('%Y-%m', '${DAY}', '-' || at || ' months'), '${DAY}',
            '2026-01-05T00:00:00.000Z', '/StaticData/x.pdf', 'sha', 1,
            '2026-01-05T00:00:00.000Z'
          FROM n`)
        const row = db.database.prepare(
          "INSERT INTO register_report_owner VALUES (?, ?, ?, ?, 0, ?, '1 %', 1000, ?)"
        )
        const wide = (text: string) => text.padEnd(MAX_TEXT_LENGTH, "X")
        const fill = (onePerson: 0 | 1) => {
          db.database.exec("DELETE FROM register_report_owner")
          for (const report of ["report0", "report1"])
            for (let no = 1; no <= MAX_OWNER_ROWS; no++)
              row.run(
                report,
                no,
                wide(`OWNER ${no} `),
                `OWNER ${no}`,
                wide(`HOLDER S0000 ${no} `),
                onePerson
              )
        }
        fill(0)
        // As many failed reads, each later than any report.
        db.database.exec(`INSERT INTO register_report_read
          SELECT 'unread' || disclosure_key, day, stock_code, 'failed', period,
            NULL, 1, parsed_at
          FROM register_report`)
        const undrawn = yield* investorHarborRead({
          focus: { kind: "stock", code: StockCode.make("S0000") },
          day: undefined,
        }).pipe(Effect.provide(budgeted(db).layer))
        assert.strictEqual(undrawn.undrawnRows.length, MAX_OWNER_ROWS)
        assert.strictEqual(undrawn.owners.length, 0)
        assert.isDefined(undrawn.unreadReport)
        fill(1)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const start = performance.now()
        const read = yield* investorHarborRead({
          focus: { kind: "stock", code: StockCode.make("S0000") },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const seconds = (performance.now() - start) / 1_000
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.strictEqual(read.registerReport?.period, "2026-01")
        assert.strictEqual(read.links.length, ABOVE_5_DAY_ROWS)
        assert.strictEqual(read.owners.length, MAX_OWNER_ROWS)
        assert.strictEqual(view.focus?.owners?.owners.length, MAX_OWNER_ROWS)
        assert.deepStrictEqual(over, [])
        assert.isBelow(seconds, 10, `${seconds.toFixed(1)} s`)
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  // Every stock's report of 60 months, its newest at the table's cap, each row
  // one of `keys` in turn.
  const reportsOf = (db: MemoryHoldingsDb, keys: ReadonlyArray<string>) => {
    db.database.exec(`WITH RECURSIVE
        n(at) AS (SELECT 0 UNION ALL SELECT at + 1 FROM n WHERE at < 59),
        s(no) AS (
          SELECT 0 UNION ALL SELECT no + 1 FROM s WHERE no < ${STOCKS.length - 1}
        )
      INSERT INTO register_report
      SELECT 'S' || printf('%04d', no) || ' ' || at, 'S' || printf('%04d', no),
        strftime('%Y-%m', '${DAY}', '-' || at || ' months'), '${DAY}',
        '2026-01-05T00:00:00.000Z', '/StaticData/x.pdf', 'sha', 1,
        '2026-01-05T00:00:00.000Z'
      FROM s, n`)
    const wide = (text: string) => text.padEnd(MAX_TEXT_LENGTH, "X")
    const row = db.database.prepare(
      "INSERT INTO register_report_owner VALUES (?, ?, ?, ?, 0, ?, '1 %', 1000, 1)"
    )
    db.database.exec("BEGIN")
    for (const stock of STOCKS.slice(0, 40))
      for (let no = 1; no <= MAX_OWNER_ROWS; no++)
        row.run(
          `${stock} 0`,
          no,
          wide("OWNER "),
          keys[(no - 1) % keys.length] ?? "",
          wide("ROUTE ")
        )
    // And each other stock's an owner.
    for (const stock of STOCKS.slice(40))
      row.run(`${stock} 0`, 1, wide("OWNER "), keys[0] ?? "", wide("ROUTE "))
    // Earlier reports name them too.
    for (const stock of STOCKS)
      for (let at = 1; at < 60; at++)
        row.run(`${stock} ${at}`, 1, "OWNER", keys[0] ?? "", null)
    db.database.exec("COMMIT")
  }

  for (const [title, focus, keys] of [
    [
      "a hub that every stock's report names",
      { kind: "holder", key: HolderKey.make(HUB) },
      [HUB],
    ],
    [
      "a stock whose hub and owners every stock's report names",
      { kind: "stock", code: StockCode.make("S0000") },
      [HUB, ...Array.from({ length: 499 }, (_, at) => `OWNER ${at}`)],
    ],
  ] as const)
    it.effect(
      `focuses ${title}, in 40 MiB`,
      () =>
        Effect.gen(function* () {
          const db = hub()
          reportsOf(db, keys)
          const { over, layer } = budgeted(db)
          const reading = investorHarborRead({ focus, day: undefined }).pipe(
            Effect.provide(layer)
          )
          // What the first read alone compiles isn't the read's to hold.
          yield* Effect.flatMap(reading, investorHarborView)
          const before = yield* retainedHeap
          const { value: read, seconds } = yield* timed(reading)
          const view = yield* investorHarborView(read)
          const retained = ((yield* retainedHeap) - before) / 2 ** 20
          assert.deepStrictEqual(over, [])
          assert.isTrue(view.focus?.reportedCut)
          // Whole stocks: the one the budget cuts is left out.
          for (const { owners } of read.reported)
            assert.lengthOf(owners, MAX_OWNER_ROWS)
          assert.isNotEmpty(read.reported)
          assert.isBelow(seconds, 10, `${seconds.toFixed(1)} s`)
          assert.isBelow(
            retained,
            HEAP_LIMIT_MIB,
            `${retained.toFixed(1)} MiB retained`
          )
          const searched = yield* timed(
            investorHarborSearchList(undefined).pipe(Effect.provide(layer))
          )
          assert.deepStrictEqual(over, [])
          assert.isBelow(
            searched.seconds,
            10,
            `${searched.seconds.toFixed(1)} s`
          )
        }),
      { timeout: 120_000 }
    )

  // One-word names listed for years in every stock, each stock's report naming
  // 500 of them at the cap, beside years of churn: who each is (a holder, off
  // the list, or the stock's alone) reads each row once over.
  for (const [title, focus] of [
    ["a stock", { kind: "stock", code: StockCode.make("S0000") }],
    ["a holder", { kind: "holder", key: HolderKey.make("WORD0") }],
    [
      "a stock's own",
      {
        kind: "holder",
        key: HolderKey.make("WORD3"),
        of: StockCode.make("S0000"),
      },
    ],
  ] as const)
    it.effect(
      `focuses ${title} among one-word owners of years of listings, in each statement's budget`,
      () =>
        Effect.gen(function* () {
          const db = hub()
          const { database } = db
          reportsOf(
            db,
            Array.from({ length: 500 }, (_, at) => `WORD${at}`)
          )
          // Every stock's WORD0 and WORD1 left the list on 40 days.
          database.exec(`
            CREATE TEMP TABLE word AS
              SELECT date('2025-01-01', '+' || d || ' days') AS day, stock_code,
                'WORD' || w AS word, 900 + w AS no
              FROM (SELECT DISTINCT stock_code FROM above_5_holder),
                (WITH RECURSIVE d(d) AS (
                  SELECT 0 UNION ALL SELECT d + 1 FROM d WHERE d < 39
                ) SELECT d FROM d),
                (SELECT 0 AS w UNION ALL SELECT 1);
            INSERT INTO above_5_holder
              SELECT day, stock_code, no, 'ISSUER', word, word, 1, 600 FROM word;
            INSERT INTO above_5_move
              SELECT date(day, '+1 day'), stock_code, word || '#' || day,
                'ISSUER', word, '[]', NULL, 'off list', '[]', NULL, 600, NULL,
                NULL, '[]', NULL FROM word;
            INSERT INTO above_5_move
              SELECT date('2020-01-01', '+' || (at % 1500) || ' days'),
                'S0000', 'FORMER HOLDER ' || at || '#1', 'ISSUER',
                'FORMER HOLDER ' || at, '[]', NULL, 'off list', '[]', NULL,
                600, NULL, NULL, '[]', NULL
              FROM (WITH RECURSIVE n(at) AS (
                SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < ${CHURNED}
              ) SELECT at FROM n);
            DROP TABLE word;`)
          const { over, layer } = budgeted(db)
          const { value: read, seconds } = yield* timed(
            investorHarborRead({ focus, day: undefined }).pipe(
              Effect.provide(layer)
            )
          )
          assert.deepStrictEqual(over, [])
          assert.isBelow(seconds, 10, `${seconds.toFixed(1)} s`)
          if (focus.kind === "stock")
            assert.deepStrictEqual(
              ["WORD0", "WORD1", "WORD3"].map(
                (word) => read.owners.find(({ holder }) => holder === word)?.of
              ),
              [undefined, undefined, focus.code]
            )
          else assert.isNotEmpty(read.reported)
          const searched = yield* timed(
            investorHarborSearchList(undefined).pipe(Effect.provide(layer))
          )
          assert.deepStrictEqual(over, [])
          assert.isBelow(
            searched.seconds,
            10,
            `${searched.seconds.toFixed(1)} s`
          )
        }),
      { timeout: 240_000 }
    )

  it.effect(
    "focuses a custodian that left a holding on each of 30 days, in 40 MiB",
    () =>
      Effect.gen(function* () {
        // One stock, each day a cap's blocks all listing the same shares,
        // so each is one a holding of its day could repeat (codex review of
        // apinrdw/kumora#741, round 4). The custodian held block n through
        // day n, and holds the last block on the as-of day.
        const days = Array.from({ length: 31 }, (_, at) =>
          new Date(Date.UTC(2025, 11, 1 + at)).toISOString().slice(0, 10)
        )
        const db = memoryHoldingsDb()
        seedAbove5AtCap(db, days, ["S0000"], ABOVE_5_DAY_ROWS)
        const { database } = db
        database.exec("UPDATE above_5_holder SET scripless = 1000")
        database.exec("UPDATE above_5_account SET scripless = 1000")
        const through = database.prepare(
          "UPDATE above_5_account SET custodian = ? WHERE data_date = ? AND no = ?"
        )
        days.forEach((date, at) =>
          through.run(
            HUB_CUSTODIAN,
            date,
            at === days.length - 1 ? ABOVE_5_DAY_ROWS : at + 1
          )
        )
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: {
            kind: "custodian",
            id: CustodianId.make("NAME:CUSTODIAN HUB"),
          },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        // No statement passes its budget, the Off list's a day at the cap:
        // it keeps the newest day whose blocks and accounts fit.
        assert.deepStrictEqual(over, [])
        // The newest holding left, and older ones said to be left out: of
        // its day's blocks, not the oldest day's a row LIMIT would keep.
        assert.strictEqual(read.links.length, 1)
        assert.strictEqual(view.focus?.offList.length, 1)
        assert.deepStrictEqual(
          read.offList.map(({ since }) => since),
          [days.at(-1)]
        )
        assert.isTrue(view.focus?.offListCut)
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 240_000 }
  )

  it.effect(
    "focuses a stock whose month holders each left the list 4,000 times, in each statement's budget",
    () =>
      Effect.gen(function* () {
        // 20 holders of the month, each key with 4,000 earlier identities
        // that left the above-5% list after the month (codex review of
        // apinrdw/kumora#741, round 6: 80,000 crossing rows).
        const db = memoryHoldingsDb()
        seedAbove5AtCap(db, [DAY], ["S0000"], 1)
        seedAbove1AtCap(db, [MONTH], ["S0000"], CROSSING_HOLDERS)
        db.database.exec(`WITH RECURSIVE n(at) AS (
            SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < ${LEAVINGS_PER_KEY}
          )
          INSERT INTO above_5_move
          SELECT '${PREV}', stock_code, holder_key || '#' || at, issuer_name,
            investor_name, '[]', NULL, 'off list', '[]', NULL, 600, NULL,
            NULL, '[]', NULL
          FROM above_1_holding, n`)
        const { over, layer } = budgeted(db)
        const before = yield* retainedHeap
        const read = yield* investorHarborRead({
          focus: { kind: "stock", code: StockCode.make("S0000") },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const view = yield* investorHarborView(read)
        const held = yield* investorHarborRead({
          focus: {
            kind: "holder",
            key: HolderKey.make(read.links[1]?.holder ?? ""),
          },
          day: undefined,
        }).pipe(Effect.provide(layer))
        const retained = ((yield* retainedHeap) - before) / 2 ** 20
        assert.deepStrictEqual(over, [])
        // Each month holder Down out of 5% since its newest leaving.
        assert.deepStrictEqual(
          read.links
            .filter(({ band }) => band === "1%")
            .map(({ crossing }) => crossing),
          Array.from({ length: CROSSING_HOLDERS }, () => ({
            kind: "down out of 5%" as const,
            since: WibDate.make(PREV),
          }))
        )
        assert.strictEqual(view.focus?.offList.length, 0)
        assert.deepStrictEqual(
          held.links.map(({ crossing }) => crossing?.kind),
          ["down out of 5%"]
        )
        assert.isBelow(
          retained,
          HEAP_LIMIT_MIB,
          `${retained.toFixed(1)} MiB retained`
        )
      }),
    { timeout: 120_000 }
  )

  it.effect(
    "lists the picker's days and the search's stocks and holders in each statement's budget",
    () =>
      Effect.gen(function* () {
        const db = hub()
        // More parsed days than a day's rows at the cap, all before DAY.
        db.database.exec(`WITH RECURSIVE n(at) AS (
            SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < ${ABOVE_5_DAY_ROWS}
          )
          INSERT INTO above_5_day
          SELECT date('2000-01-01', '+' || at || ' days'), 'sha', 1,
            '2026-11-25T00:00:00Z'
          FROM n`)
        const { over, layer } = budgeted(db)
        const read = yield* investorHarborRead({
          focus: undefined,
          day: undefined,
        }).pipe(Effect.provide(layer))
        const list = yield* investorHarborSearchList(undefined).pipe(
          Effect.provide(layer)
        )
        assert.deepStrictEqual(over, [])
        // The newest days that fit, oldest first, up to the map's.
        assert.strictEqual(read.days.length, ABOVE_5_DAY_ROWS)
        assert.strictEqual(read.days.at(-1), DAY)
        assert.strictEqual(list.stocks.length, STOCKS.length)
      }),
    { timeout: 120_000 }
  )
})

// The slowest an Off list read may take at the parse's caps: each of its
// statements joins rows once over, never a block with every block of its
// day (codex review of apinrdw/kumora#741, round 9: 8,000 former holdings
// of one stock-day at the same shares paired 64 million blocks, 20 s and
// more a statement). Generous, so a slow machine still passes.
const OFF_LIST_SECONDS = 10

describe("Investor Harbor's Off list in time", () => {
  // A stock-day at the cap whose every block was held through the hub
  // custodian, none of them still held on DAY, through which it holds one
  // block of another key.
  const leftThroughHub = (shares: "same" | "distinct") => {
    const db = memoryHoldingsDb()
    seedAbove5AtCap(db, [PREV, DAY], ["S0000"], ABOVE_5_DAY_ROWS)
    const { database } = db
    if (shares === "same")
      database.exec(`UPDATE above_5_holder SET scripless = 1000
        WHERE data_date = '${PREV}'`)
    database
      .prepare(
        `UPDATE above_5_account SET custodian = ?1
          WHERE data_date = '${PREV}' OR no = 1`
      )
      .run(HUB_CUSTODIAN)
    database.exec(`UPDATE above_5_holder SET holder_key = holder_key || 'Y'
      WHERE data_date = '${DAY}'`)
    return db
  }

  for (const shares of ["same", "distinct"] as const)
    it.effect(
      `reads a custodian's Off list of a stock-day's every block at ${shares} shares in ${OFF_LIST_SECONDS} s`,
      () =>
        Effect.gen(function* () {
          const db = leftThroughHub(shares)
          const { value: read, seconds } = yield* timed(
            investorHarborRead({
              focus: {
                kind: "custodian",
                id: CustodianId.make("NAME:CUSTODIAN HUB"),
              },
              day: undefined,
            }).pipe(Effect.provide(budgeted(db).layer))
          )
          assert.isNotEmpty(read.offList)
          assert.isBelow(seconds, OFF_LIST_SECONDS, `${seconds.toFixed(1)} s`)
        }),
      { timeout: 600_000 }
    )

  it.effect(
    `reads a custodian's Off list of 10 days' every block, the as-of day's all still held, in ${OFF_LIST_SECONDS} s`,
    () =>
      Effect.gen(function* () {
        // Every block of every day through the hub, each day's keys its
        // own: 80,000 earlier holdings, each set against the 8,000 still
        // held (round 9, again).
        const days = Array.from({ length: 11 }, (_, at) =>
          new Date(Date.UTC(2025, 11, 1 + at)).toISOString().slice(0, 10)
        )
        const db = memoryHoldingsDb()
        seedAbove5AtCap(db, days, ["S0000"], ABOVE_5_DAY_ROWS)
        db.database.exec(`UPDATE above_5_holder SET scripless = 1000,
          holder_key = holder_key || data_date`)
        db.database
          .prepare("UPDATE above_5_account SET custodian = ?")
          .run(HUB_CUSTODIAN)
        const { value: read, seconds } = yield* timed(
          investorHarborRead({
            focus: {
              kind: "custodian",
              id: CustodianId.make("NAME:CUSTODIAN HUB"),
            },
            day: undefined,
          }).pipe(Effect.provide(budgeted(db).layer))
        )
        assert.isTrue(read.offListCut)
        assert.isBelow(seconds, OFF_LIST_SECONDS, `${seconds.toFixed(1)} s`)
      }),
    { timeout: 600_000 }
  )

  it.effect(
    `reads a holder's Off list of a leaving a day across 8,000 days in ${OFF_LIST_SECONDS} s`,
    () =>
      Effect.gen(function* () {
        const db = hub()
        // The hub's identities left one stock a day, ten each, 8,000 days.
        db.database.exec(`WITH RECURSIVE n(at) AS (
            SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < ${CHURNED}
          )
          INSERT INTO above_5_move
          SELECT date('2000-01-01', '+' || (at % ${ABOVE_5_DAY_ROWS}) || ' days'),
            'S' || printf('%04d', at % ${STOCKS.length}),
            '${HUB}#' || (at + 1), 'ISSUER', '${HUB}', '[]', NULL,
            'off list', '[]', NULL, 600, NULL, NULL, '[]', NULL
          FROM n`)
        const { value: read, seconds } = yield* timed(
          investorHarborRead({
            focus: { kind: "holder", key: HolderKey.make(HUB) },
            day: undefined,
          }).pipe(Effect.provide(budgeted(db).layer))
        )
        assert.isTrue(read.offListCut)
        assert.isBelow(seconds, OFF_LIST_SECONDS, `${seconds.toFixed(1)} s`)
      }),
    { timeout: 600_000 }
  )
})
