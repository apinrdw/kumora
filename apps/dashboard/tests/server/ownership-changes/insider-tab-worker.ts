// A Node worker thread that seeds memory HoldingsDb, ArchiveDb and
// BrokerTotalsDb with one stock's KSEI record, the ownership changes of its
// holders and its close on each day of the last year, and reads its
// Insider tab whole (insider-tab-heap.test.ts). It posts how many of the
// page's filed rows KSEI's record agrees with and how many KSEI moves it
// lists, or the failure's message. Vite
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
  // Holders with a line on each of `days` days, HOLDER1 and on, or all of
  // them HOLDER1 to every report where `oneName`, as identities of one key.
  readonly holders: number
  readonly days: number
  readonly oneName: boolean
  readonly custodians: ReadonlyArray<string>
  // Ownership changes of one day, published a minute apart, newest last.
  readonly changes: number
  readonly transactions: number
  // The shares each of them buys, and those each line goes up by.
  readonly bought: number
  readonly change: number
  readonly purpose: string
  readonly date: string
  // Its disclosure's title.
  readonly title: string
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
  SELECT date('2026-12-23', (1 - i) || ' days'), 'CAPS',
    CASE WHEN :oneName THEN 'HOLDER1#' || k ELSE 'HOLDER' || k || '#1' END,
    'Issuer', 'HOLDER' || CASE WHEN :oneName THEN 1 ELSE k END, '[]', 'up',
    :through, :change, 600, 601, '[]'
  FROM n, h WHERE i <= :days`,
  {
    n: Math.max(seed.days, seed.holders),
    days: seed.days,
    holders: seed.holders,
    through: JSON.stringify(seed.custodians),
    change: seed.change,
    oneName: Number(seed.oneName),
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
archive.database
  .prepare(
    `${NUMBERS} INSERT INTO disclosure_version (disclosure_key, language, day,
      object_key, stored_at, title)
    SELECT strftime('%Y%m%d%H%M%S', '2026-12-01', i || ' minutes') || '-K',
      'id', '2026-12-23', 'k', 'x', :title || i FROM n`
  )
  .run({ n: seed.changes, title: seed.title })
run(
  `INSERT INTO ownership_change_holder SELECT disclosure_key, 1, 'HOLDER1',
    'HOLDER1', 1, NULL, NULL, NULL, NULL, 1 FROM ownership_change`,
  {}
)
run(
  `${NUMBERS} INSERT INTO ownership_change_transaction SELECT disclosure_key,
    1, i, 'buy', 'direct', :bought, 100, :date, :purpose || i
    FROM ownership_change, n`,
  {
    n: seed.transactions,
    bought: seed.bought,
    purpose: seed.purpose,
    date: seed.date,
  }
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
      Effect.map(({ changes: { rows } }) => {
        const filed = rows.filter(({ kind }) => kind === "filed")
        return (
          `${filed.filter(({ ksei }) => ksei !== undefined).length} of ` +
          `${filed.length} filed, ${rows.length - filed.length} KSEI`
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
