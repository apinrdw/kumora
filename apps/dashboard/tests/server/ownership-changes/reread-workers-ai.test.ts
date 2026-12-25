// The changes Workers AI read before its share figures were held to its
// files' text (ticket apinrdw/kumora#1160): once, on deploy, their reads and
// rows are gone, so the next runs read them again, and the rules' are kept.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { MIGRATIONS } from "../holdings/memory-holdings-db.ts"
import { memoryD1 } from "../memory-d1.ts"

// The last HoldingsDb migration from before the check.
const BEFORE = "0023_ownership_change_over_cap.sql"

const migrations = (which: (name: string) => boolean) =>
  Object.fromEntries(
    Object.entries(MIGRATIONS).filter(([path]) =>
      which(path.slice(path.lastIndexOf("/") + 1))
    )
  )

describe("the ownership changes Workers AI read before the figure check", () => {
  it.effect("are read again, their rows gone, and no other is", () =>
    Effect.gen(function* () {
      const { database } = memoryD1(migrations((name) => name <= BEFORE))
      // Read by the rules; by Workers AI; one Workers AI found no figures in,
      // which has no figure to check; and one whose later read failed, which
      // kept the rows of an earlier one that may be Workers AI's.
      for (const [key, outcome, costTicks, stored] of [
        ["RULES", "parsed", 0, true],
        ["AI", "parsed", 16_500_000, true],
        ["LETTER", "failed", 3_505_484, false],
        ["KEPT", "failed", 0, true],
      ] as const) {
        database
          .prepare(
            "INSERT INTO ownership_change_read (disclosure_key, day, " +
              "stock_code, outcome, parser_version, cost_ticks, read_at) " +
              "VALUES (?, '2026-10-21', 'SPMA', ?, 'rules/1+gpt-oss-120b/1', " +
              "?, '')"
          )
          .run(key, outcome, costTicks)
        if (!stored) continue
        database
          .prepare(
            "INSERT INTO ownership_change (disclosure_key, stock_code, day, " +
              "published_at, path, sha256, adds_up, parser_version, " +
              "parsed_at) VALUES (?, 'SPMA', '2026-10-21', '', '/a.pdf', " +
              "'ab', 0, 'rules/1+gpt-oss-120b/1', '')"
          )
          .run(key)
        database
          .prepare(
            "INSERT INTO ownership_change_holder (disclosure_key, number, " +
              "holder, holder_key, adds_up) VALUES (?, 1, 'A', 'A', 0)"
          )
          .run(key)
        database
          .prepare(
            "INSERT INTO ownership_change_transaction (disclosure_key, " +
              "holder_number, number, kind) VALUES (?, 1, 1, 'sell')"
          )
          .run(key)
      }

      for (const sql of Object.values(migrations((name) => name > BEFORE)))
        database.exec(sql)

      const keysOf = (table: string) =>
        database
          .prepare(`SELECT disclosure_key AS key FROM ${table} ORDER BY 1`)
          .all()
          .map(({ key }) => key)
      assert.deepStrictEqual(keysOf("ownership_change_read"), [
        "LETTER",
        "RULES",
      ])
      for (const table of [
        "ownership_change",
        "ownership_change_holder",
        "ownership_change_transaction",
      ])
        assert.deepStrictEqual(keysOf(table), ["RULES"], table)
    })
  )
})
