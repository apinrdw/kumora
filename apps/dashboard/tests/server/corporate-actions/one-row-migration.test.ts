// archive-migrations/0021: of the rows two parses left for one Stockbit
// action, the one the newest reply confirmed stays, and no second row can
// be written again.
import { assert, describe, it } from "@effect/vitest"

import { MIGRATIONS } from "../archive/memory-archive-db.ts"
import { memoryD1 } from "../memory-d1.ts"

const ONE_ROW = "0021_corporate_action_one_row_per_stockbit_id.sql"

const before = Object.fromEntries(
  Object.entries(MIGRATIONS).filter(
    ([name]) => name.split("/").at(-1)! < ONE_ROW
  )
)
const oneRow = Object.entries(MIGRATIONS).find(([name]) =>
  name.endsWith(`/${ONE_ROW}`)
)![1]

const INSERT =
  "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, status, source, stockbit_id, confirmed_at, confirmed_id) VALUES (?, ?, ?, 1, 5, 'held', 'seed', ?, ?, ?)"

describe("the migration that keeps one row per Stockbit action", () => {
  it("keeps the row the newest reply confirmed, and every row that shares no id", () => {
    const { database } = memoryD1(before)
    const insert = database.prepare(INSERT)
    // Stockbit's split `one`, left at three ex-dates.
    insert.run("RMKE", "split", "2026-12-21", "one", "2026-12-23T01:40Z", 1)
    insert.run("RMKE", "split", "2026-12-22", "one", "2026-12-23T01:41Z", 2)
    insert.run("RMKE", "split", "2026-12-23", "one", "2026-12-23T01:40Z", 3)
    // A reverse split's ids are their own.
    insert.run("RMKE", "reverse_split", "2026-12-21", "one", "2026-12-23Z", 4)
    // Another action, and two rows seeded by hand.
    insert.run("AKRA", "split", "2026-12-21", "two", "2026-12-23T01:40Z", 1)
    insert.run("BBCA", "split", "2026-12-21", null, null, null)
    insert.run("BBCA", "split", "2026-12-22", null, null, null)
    database.exec(oneRow)
    assert.deepStrictEqual(
      database
        .prepare(
          "SELECT code || ' ' || kind || ' ' || ex_date AS row FROM corporate_action ORDER BY code, kind, ex_date"
        )
        .all()
        .map(({ row }) => row),
      [
        "AKRA split 2026-12-21",
        "BBCA split 2026-12-21",
        "BBCA split 2026-12-22",
        "RMKE reverse_split 2026-12-21",
        "RMKE split 2026-12-22",
      ]
    )
    assert.throws(
      () => insert.run("RMKE", "split", "2026-12-24", "one", "2026-12-24Z", 9),
      /UNIQUE/
    )
  })
})
