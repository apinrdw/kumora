// A Node worker thread that seeds memory HoldingsDb, ArchiveDb and
// BrokerTotalsDb with one stock's KSEI record, the ownership changes of its
// holders and its close on each day of the last year, and reads its
// Insider tab whole and writes the answer out, as the page is sent it
// (insider-tab-heap.test.ts). It posts how many of the page's filed rows
// KSEI's record agrees with, how many KSEI moves it lists and how many
// transactions, every one a buy, the answer holds, or the failure's message.
// Vite
// bundles it (`bundled` in ../holdings/bounded-heap.ts), so it is handed the
// migrations.
import { parentPort, workerData } from "node:worker_threads"

import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Layer } from "effect"

import { ArchiveDb } from "@/server/archive/archive-db"
import { BrokerTotalsDb } from "@/server/broker-totals/db"
import { HoldingsDb } from "@/server/holdings/db"
import { insiderTab } from "@/server/ownership-changes/insider-tab"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

export interface InsiderTabSeed {
  readonly holdings: Record<string, string>
  readonly archive: Record<string, string>
  readonly totals: Record<string, string>
  // Holders with a line on each of `days` days, HOLDER1 and on.
  readonly holders: number
  readonly days: number
  readonly custodians: ReadonlyArray<string>
  // Ownership changes on those days, a minute apart, newest last.
  readonly changes: number
  readonly transactions: number
  readonly purpose: string
  readonly source: "ksei" | undefined
}

const seed = workerData as InsiderTabSeed

const holdings = memoryD1(seed.holdings)
const archive = memoryD1(seed.archive)
const totals = memoryD1(seed.totals)

const NUMBERS =
  "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < :n)"
const run = (sql: string, params: Record<string, string | number>) =>
  holdings.database.prepare(sql).run(params)

run(
  `${NUMBERS}, h(k) AS (SELECT i FROM n WHERE i <= :holders)
  INSERT INTO above_5_move (data_date, stock_code, holder, issuer_name, name,
    aliases, move, through, share_change, stake_before, stake_now, trend)
  SELECT date('2026-12-23', (1 - i) || ' days'), 'CAPS', 'HOLDER' || k || '#1',
    'Issuer', 'HOLDER' || k, '[]', 'up', :through, :shares, 600, 601, '[]'
  FROM n, h WHERE i <= :days`,
  {
    n: Math.max(seed.days, seed.holders),
    days: seed.days,
    holders: seed.holders,
    through: JSON.stringify(seed.custodians),
    shares: seed.transactions * 100,
  }
)
run(
  `${NUMBERS} INSERT INTO ownership_change SELECT 
    strftime('%Y%m%d%H%M%S', '2026-12-01', i || ' minutes') || '-K',
    'CAPS', '2026-12-23',
    strftime('%Y-%m-%dT%H:%M:%S.000Z', '2026-12-01', i || ' minutes'),
    'p', 's', 1, 'v', 'x' FROM n`,
  { n: seed.changes }
)
run(
  `INSERT INTO ownership_change_holder SELECT disclosure_key, 1, 'HOLDER1',
    'HOLDER1', 1, NULL, NULL, NULL, NULL, 1 FROM ownership_change`,
  {}
)
run(
  `${NUMBERS} INSERT INTO ownership_change_transaction SELECT disclosure_key,
    1, i, 'buy', 'direct', 100, 100, '2026-12-22', :purpose || i
    FROM ownership_change, n`,
  { n: seed.transactions, purpose: seed.purpose }
)

totals.database
  .prepare(
    `${NUMBERS} INSERT INTO candles SELECT 'CAPS',
      date('2026-12-26', -i || ' days'), 1, 1, 1, 100, 1, 1, 1 FROM n`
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
    insiderTab(
      StockCode.make("CAPS"),
      undefined,
      { source: seed.source },
      WibDate.make("2026-12-26")
    ).pipe(
      Effect.map((answer) => {
        const sent = JSON.stringify(answer)
        const { rows } = answer.changes
        const filed = rows.filter(({ kind }) => kind === "filed")
        return (
          `${filed.filter(({ ksei }) => ksei !== undefined).length} of ` +
          `${filed.length} filed, ${rows.length - filed.length} KSEI, ` +
          `${sent.split('"kind":"buy"').length - 1} transactions`
        )
      }),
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
