// The memory HoldingsDb, ArchiveDb and BrokerTotalsDb a heap test's worker
// thread seeds and reads (insider-tab-worker.ts, net-buying-worker.ts), with
// stock CAPS's close, a built day, on each of the 420 days up to 25 December
// 2026.
import { Effect, Layer } from "effect"

import { ArchiveDb } from "@/server/archive/archive-db"
import { BrokerTotalsDb } from "@/server/broker-totals/db"
import { HoldingsDb } from "@/server/holdings/db"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

// Each database's migrations: a worker is handed them.
export interface WorkerMigrations {
  readonly holdings: Record<string, string>
  readonly archive: Record<string, string>
  readonly totals: Record<string, string>
}

// A CTE `n` of the numbers `i` from 1 to `:n`.
export const NUMBERS =
  "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < :n)"

const rowsOf = (db: MemoryD1) => (batch: Parameters<MemoryD1["batch"]>[0]) =>
  db.batch(batch).pipe(
    Effect.map(({ rows }) => rows),
    Effect.orDie
  )

export const workerDbs = (migrations: WorkerMigrations) => {
  const holdings = memoryD1(migrations.holdings)
  const archive = memoryD1(migrations.archive)
  const totals = memoryD1(migrations.totals)
  totals.database
    .prepare(
      `${NUMBERS} INSERT INTO candles SELECT 'CAPS',
        date('2026-12-26', -i || ' days'), 1, 1, 1, 100, 1, 1, 1 FROM n`
    )
    .run({ n: 420 })
  totals.database.exec(
    "INSERT INTO built_days SELECT day, 1, 'x', 0 FROM candles"
  )
  return {
    holdings,
    archive,
    layer: Layer.mergeAll(
      Layer.succeed(HoldingsDb, HoldingsDb.of({ batch: rowsOf(holdings) })),
      Layer.succeed(ArchiveDb, ArchiveDb.of({ batch: rowsOf(archive) })),
      Layer.succeed(
        BrokerTotalsDb,
        BrokerTotalsDb.of({
          batch: (statements) => totals.batch(statements).pipe(Effect.orDie),
        })
      )
    ),
  }
}
