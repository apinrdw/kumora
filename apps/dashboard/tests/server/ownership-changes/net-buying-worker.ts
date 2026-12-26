// A Node worker thread that seeds memory HoldingsDb and ArchiveDb with
// `changes` ownership changes of one stock, each published in December 2026
// with one holder's report of `transactions` buys of the 330 days up to 1
// December 2026, and memory BrokerTotalsDb with the stock's close on each day,
// and reads its insider net buying (net-buying-heap.test.ts). It posts how many
// changes it left unread, how many trades have no value and how many reports
// are replaced, or the failure's message. Vite bundles it (`bundled` in
// ../holdings/bounded-heap.ts), so it is handed the migrations.
import { parentPort, workerData } from "node:worker_threads"

import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { ArchiveDb } from "@/server/archive/archive-db"
import { BrokerTotalsDb } from "@/server/broker-totals/db"
import { HoldingsDb } from "@/server/holdings/db"
import { stockNetBuying } from "@/server/ownership-changes/net-buying"
import { OWNERSHIP_PARSER_VERSION } from "@/server/ownership-changes/version"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

export interface NetBuyingSeed {
  readonly holdings: Record<string, string>
  readonly archive: Record<string, string>
  readonly totals: Record<string, string>
  readonly changes: number
  readonly transactions: number
  // Every change a correction whose report has the same transactions on the
  // same days, so each replaces the one before it; else the days differ from
  // one change to the next.
  readonly corrections: boolean
  readonly holder: string
  // The characters of each purpose, a transaction's number with zeros before.
  readonly purposeLength: number
}

const seed = workerData as NetBuyingSeed

const holdings = memoryD1(seed.holdings)
const archive = memoryD1(seed.archive)
const totals = memoryD1(seed.totals)

const NUMBERS =
  "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < :n)"
// The change `i`, a minute after the one before it, from 1 Dec 2026 on.
const KEY = "strftime('%Y%m%d%H%M%S', '2026-12-01', i || ' minutes') || '-K'"
const DAY = "date('2026-12-01', i || ' minutes')"

holdings.database
  .prepare(
    `${NUMBERS} INSERT INTO ownership_change SELECT ${KEY}, 'CAPS', ${DAY}, strftime('%Y-%m-%dT%H:%M:%S.000Z', '2026-12-01', i || ' minutes'), 'p', 's', 1, 'v', 'x' FROM n`
  )
  .run({ n: seed.changes })
holdings.database
  .prepare(
    "INSERT INTO ownership_change_holder SELECT disclosure_key, 1, :holder, upper(:holder), 1, NULL, NULL, NULL, NULL, 1 FROM ownership_change"
  )
  .run({ holder: seed.holder })
holdings.database
  .prepare(
    `${NUMBERS} INSERT INTO ownership_change_transaction SELECT disclosure_key, 1, i, 'buy', 'direct', i, 100, date('2026-12-01', -((i + iif(:corrections, 0, substr(disclosure_key, 9, 4))) % 330) || ' days'), printf('%0' || :length || 'd', i) FROM ownership_change, n`
  )
  .run({
    n: seed.transactions,
    corrections: Number(seed.corrections),
    length: seed.purposeLength,
  })
holdings.database
  .prepare(
    "INSERT INTO ownership_change_read (disclosure_key, day, stock_code, outcome, parser_version, cost_ticks, read_at) SELECT disclosure_key, day, stock_code, 'parsed', ?, 0, 'x' FROM ownership_change"
  )
  .run(OWNERSHIP_PARSER_VERSION)
archive.database
  .prepare(
    `${NUMBERS} INSERT INTO disclosure_version (disclosure_key, language, day, object_key, stored_at, title, stock_code, category) SELECT ${KEY}, 'id', ${DAY}, 'x', 'y', :title, 'CAPS', 'ownership-change' FROM n`
  )
  .run({
    n: seed.changes,
    title: `Laporan Kepemilikan Saham${seed.corrections ? " (KOREKSI)" : ""}`,
  })

totals.database
  .prepare(
    `${NUMBERS} INSERT INTO candles SELECT 'CAPS', date('2026-12-26', -i || ' days'), 1, 1, 1, 100, 1, 1, 1 FROM n`
  )
  .run({ n: 400 })
totals.database.exec(
  "INSERT INTO built_days SELECT day, 1, 'x', 0 FROM candles"
)

const rowsOf = (db: MemoryD1) => (batch: Parameters<MemoryD1["batch"]>[0]) =>
  db.batch(batch).pipe(
    Effect.map(({ rows }) => rows),
    Effect.orDie
  )

parentPort?.postMessage(
  await Effect.runPromise(
    stockNetBuying(StockCode.make("CAPS"), WibDate.make("2026-12-26")).pipe(
      Effect.map(
        (net) =>
          `${net?.figures.unread} unread, ${net?.figures.rows[0]?.year.unvalued} with no value, ${net?.figures.leftOut.find(({ reason }) => reason === "replaced")?.reports ?? 0} replaced`
      ),
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HoldingsDb, HoldingsDb.of({ batch: rowsOf(holdings) })),
          Layer.succeed(ArchiveDb, ArchiveDb.of({ batch: rowsOf(archive) })),
          Layer.succeed(
            BrokerTotalsDb,
            BrokerTotalsDb.of({
              batch: (statements) =>
                totals.batch(statements).pipe(Effect.orDie),
            })
          )
        )
      )
    )
  )
)
