// Parsed classification months in which a stock holds shares in every
// classification and origin, the most rows a month can have of it, written
// straight into a memory HoldingsDb, for the stock page's bounded-memory test.
import { CLASSIFICATIONS } from "@/domain/holdings"

import type { MemoryD1 } from "../memory-d1.ts"

export const seedCompositionsAtCap = (
  { database }: Pick<MemoryD1, "database">,
  dates: ReadonlyArray<string>,
  code: string
) => {
  const month = database.prepare(
    `INSERT INTO classification_month
      (data_date, sha256, parser_version, parsed_at, split)
      VALUES (?, 'sha', 1, '2026-11-25T00:00:00Z', 1)`
  )
  const stock = database.prepare(
    "INSERT INTO classification_stock_month VALUES (?, ?, ?, 120000000000)"
  )
  const holding = database.prepare(
    "INSERT INTO classification_holding VALUES (?, ?, ?, ?, ?)"
  )
  database.exec("BEGIN")
  dates.forEach((date, at) => {
    month.run(date)
    stock.run(date, code, `ISSUER ${code}`)
    for (const classification of Object.keys(CLASSIFICATIONS))
      for (const [origin, shares] of [
        ["local", 1_000_000_000 + at],
        ["foreign", 2_000_000_000 + at],
        ["combined", 3_000_000_000 + 2 * at],
      ] as const)
        holding.run(date, code, classification, origin, shares)
  })
  database.exec("COMMIT")
}
