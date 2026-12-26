// A Node worker thread that seeds memory HoldingsDb and ArchiveDb with one
// stock's `changes`, each with one holder's report of `transactions`
// buys, and reads its insider net buying (net-buying-heap.test.ts). It posts
// how many changes it left unread, or the failure's message. Vite bundles it
// (`bundled` in ../holdings/bounded-heap.ts), so it is handed the
// migrations.
import { parentPort, workerData } from "node:worker_threads"

import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { ArchiveDb } from "@/server/archive/archive-db"
import { HoldingsDb } from "@/server/holdings/db"
import { stockNetBuying } from "@/server/ownership-changes/net-buying"
import { OWNERSHIP_PARSER_VERSION } from "@/server/ownership-changes/version"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

export interface NetBuyingSeed {
  readonly holdings: Record<string, string>
  readonly archive: Record<string, string>
  readonly changes: number
  readonly transactions: number
  // Every report a correction, with these transactions the same in each.
  readonly corrections: boolean
  readonly purpose: string
}

const seed = workerData as NetBuyingSeed

const holdings = memoryD1(seed.holdings)
const archive = memoryD1(seed.archive)

const NUMBERS =
  "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < :n)"
// The change `i`, a minute after the one before it, on 1 to 25 Dec 2026.
const KEY = "strftime('%Y%m%d%H%M%S', '2026-12-01', i || ' minutes') || '-K'"
const DAY = "date('2026-12-01', i || ' minutes')"

holdings.database
  .prepare(
    `${NUMBERS} INSERT INTO ownership_change SELECT ${KEY}, 'CAPS', ${DAY}, strftime('%Y-%m-%dT%H:%M:%S.000Z', '2026-12-01', i || ' minutes'), 'p', 's', 1, 'v', 'x' FROM n`
  )
  .run({ n: seed.changes })
holdings.database.exec(
  "INSERT INTO ownership_change_holder SELECT disclosure_key, 1, 'Budi Santoso', 'BUDI SANTOSO', 1, NULL, NULL, NULL, NULL, 1 FROM ownership_change"
)
holdings.database
  .prepare(
    `${NUMBERS} INSERT INTO ownership_change_transaction SELECT disclosure_key, 1, i, 'buy', 'direct', i, 100, '2026-12-01', :purpose || i FROM ownership_change, n`
  )
  .run({ n: seed.transactions, purpose: seed.purpose })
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

const rowsOf = (db: MemoryD1) => (batch: Parameters<MemoryD1["batch"]>[0]) =>
  db.batch(batch).pipe(
    Effect.map(({ rows }) => rows),
    Effect.orDie
  )

parentPort?.postMessage(
  await Effect.runPromise(
    stockNetBuying(StockCode.make("CAPS"), WibDate.make("2026-12-26")).pipe(
      Effect.map((net) => `${net?.figures.unread} unread`),
      Effect.provide(
        Layer.merge(
          Layer.succeed(HoldingsDb, HoldingsDb.of({ batch: rowsOf(holdings) })),
          Layer.succeed(ArchiveDb, ArchiveDb.of({ batch: rowsOf(archive) }))
        )
      )
    )
  )
)
