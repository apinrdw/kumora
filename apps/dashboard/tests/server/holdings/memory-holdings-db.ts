// Parsed holdings for tests: a memory D1 (../memory-d1.ts) with
// holdings-migrations/ applied, behind the HoldingsDb service the code uses.
import { Effect, Layer } from "effect"

import { HoldingsDb, HoldingsDbError } from "@/server/holdings/db"
import type { MonthTables } from "@/server/holdings/months-to-parse"

import { memoryD1, type MemoryD1 } from "../memory-d1.ts"

// holdings-migrations/, by path.
export const MIGRATIONS = import.meta.glob<string>(
  "../../../holdings-migrations/*.sql",
  { query: "?raw", import: "default", eager: true }
)

export interface MemoryHoldingsDb extends MemoryD1 {
  readonly layer: Layer.Layer<HoldingsDb>
}

export const memoryHoldingsDb = (): MemoryHoldingsDb => {
  const db = memoryD1(MIGRATIONS)
  return Object.assign(db, {
    layer: Layer.succeed(
      HoldingsDb,
      HoldingsDb.of({
        batch: (statements) =>
          db.batch(statements).pipe(
            Effect.map(({ rows }) => rows),
            Effect.mapError((cause) => new HoldingsDbError({ cause }))
          ),
      })
    ),
  })
}

// Leaves the month at `date` as a parse run left it that rejected its report,
// by a rule the parser of the same version no longer has: what a fix that
// only stops a refusal finds (apinrdw/kumora#1351).
export const rejectMonth = (
  { database }: MemoryHoldingsDb,
  { month, stock, dateColumn }: MonthTables,
  date: string
) => {
  database
    .prepare(
      "INSERT INTO unparsed_month (month_table, date, sha256, parser_version, outcome, message, run, read_at) " +
        `SELECT ?, ${dateColumn}, sha256, parser_version, 'rejected', 'Refused by an earlier rule', 'cron-2026-11-14', parsed_at ` +
        `FROM ${month} WHERE ${dateColumn} = ?`
    )
    .run(month, date)
  for (const table of [stock, month])
    database.prepare(`DELETE FROM ${table} WHERE ${dateColumn} = ?`).run(date)
}
