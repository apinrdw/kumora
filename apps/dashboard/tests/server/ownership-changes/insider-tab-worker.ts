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
  // Holders with a line on each of `days` days, HOLDER1 and on, or all of
  // them HOLDER1 to every report where `oneName`, as identities of one key.
  readonly holders: number
  readonly days: number
  readonly oneName: boolean
  readonly custodians: ReadonlyArray<string>
  // Ownership changes of one day, published a minute apart, newest last.
  readonly changes: number
  readonly transactions: number
  // The days a change's transactions fall on in turn, each with a stored
  // inferred broker that was matched on an earlier day, where `date` is one.
  readonly tradeDays: number
  // The shares each of them buys, and those each line goes up by.
  readonly bought: number
  readonly change: number
  readonly purpose: string
  readonly date: string
  // Its disclosure's title.
  readonly title: string
  readonly source: "ksei" | undefined
  readonly broker: string | undefined
}

const seed = workerData as InsiderTabSeed

const { holdings, archive, layer } = workerDbs(seed)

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
    1, i, 'buy', 'direct', :bought, 100,
    COALESCE(date(:date, -((i - 1) % :tradeDays) || ' days'), :date),
    :purpose || i
    FROM ownership_change, n`,
  {
    n: seed.transactions,
    bought: seed.bought,
    purpose: seed.purpose,
    date: seed.date,
    tradeDays: seed.tradeDays,
  }
)
run(
  `INSERT INTO inferred_broker_match (disclosure_key, holder_number, kind, day,
    outcome, broker, fit, matched_day, broker_lots, parsed_at, built_at,
    rule_version, earlier_day, earlier_built_at)
  SELECT DISTINCT disclosure_key, 1, 'buy', date, 'named', 'YP', 'exact',
    date(date, '-2 days'), 1, 'x', 'x', :version, date(date, '-2 days'), 'x'
  FROM ownership_change_transaction WHERE date(date) IS NOT NULL`,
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
