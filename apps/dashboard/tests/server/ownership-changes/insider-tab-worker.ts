// A Node worker thread that seeds memory HoldingsDb, ArchiveDb and
// BrokerTotalsDb with one stock's KSEI record, the ownership changes of its
// holders and its close on each day of the last year, and reads its
// Insider tab whole and writes the answer out, as the page is sent it
// (insider-tab-heap.test.ts). It posts how many of the page's filed rows
// KSEI's record agrees with, how many KSEI moves it lists, how many
// transactions, every one a buy, the answer holds and how many of them name an
// inferred broker, or the failure's message.
// Vite
// bundles it (`bundled` in ../holdings/bounded-heap.ts), so it is handed the
// migrations.
import { parentPort, workerData } from "node:worker_threads"

import { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import { INFERRED_BROKER_VERSION } from "@/server/inferred-brokers/version"
import { insiderTab } from "@/server/ownership-changes/insider-tab"

import { NUMBERS, workerDbs, type WorkerMigrations } from "./worker-dbs.ts"

export interface InsiderTabSeed extends WorkerMigrations {
  // Holders with a line on each of `days` days, HOLDER1 and on.
  readonly holders: number
  readonly days: number
  readonly custodians: ReadonlyArray<string>
  // Ownership changes on those days, a minute apart, newest last.
  readonly changes: number
  readonly transactions: number
  // The days a change's transactions fall on in turn, each with a stored
  // inferred broker that was matched on an earlier day.
  readonly tradeDays: number
  readonly purpose: string
  readonly source: "ksei" | undefined
  readonly broker: string | undefined
}

const seed = workerData as InsiderTabSeed

const { holdings, layer } = workerDbs(seed)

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
    1, i, 'buy', 'direct', 100, 100,
    date('2026-12-22', -((i - 1) % :tradeDays) || ' days'), :purpose || i
    FROM ownership_change, n`,
  {
    n: seed.transactions,
    purpose: seed.purpose,
    tradeDays: seed.tradeDays,
  }
)
run(
  `INSERT INTO inferred_broker_match (disclosure_key, holder_number, kind, day,
    outcome, broker, fit, matched_day, broker_lots, parsed_at, built_at,
    rule_version, earlier_day, earlier_built_at)
  SELECT DISTINCT disclosure_key, 1, 'buy', date, 'named', 'YP', 'exact',
    date(date, '-2 days'), 1, 'x', 'x', :version, date(date, '-2 days'), 'x'
  FROM ownership_change_transaction`,
  { version: INFERRED_BROKER_VERSION }
)

parentPort?.postMessage(
  await Effect.runPromise(
    insiderTab(
      StockCode.make("CAPS"),
      undefined,
      {
        source: seed.source,
        broker:
          seed.broker === undefined ? undefined : BrokerCode.make(seed.broker),
      },
      WibDate.make("2026-12-26")
    ).pipe(
      Effect.map((answer) => {
        const sent = JSON.stringify(answer)
        const { rows } = answer.changes
        const filed = rows.filter(({ kind }) => kind === "filed")
        return (
          `${filed.filter(({ ksei }) => ksei !== undefined).length} of ` +
          `${filed.length} filed, ${rows.length - filed.length} KSEI, ` +
          `${sent.split('"kind":"buy"').length - 1} transactions, ` +
          `${sent.split('"_tag":"Inferred"').length - 1} inferred`
        )
      }),
      Effect.provide(layer)
    )
  )
)
