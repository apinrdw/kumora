// archive-migrations/0036: the two corporate-action tables are made again to
// take bonus shares, with every row and every guard they had.
import { assert, describe, it } from "@effect/vitest"

import { MIGRATIONS } from "../archive/memory-archive-db.ts"
import { memoryD1 } from "../memory-d1.ts"

const BONUS = "0036_bonus_shares.sql"

const fileOf = (path: string) => path.split("/").at(-1)!
const before = Object.fromEntries(
  Object.entries(MIGRATIONS).filter(([path]) => fileOf(path) < BONUS)
)
const migration = Object.entries(MIGRATIONS).find(
  ([path]) => fileOf(path) === BONUS
)![1]

const setup = () => {
  const { database } = memoryD1(before)
  database.exec(`
    INSERT INTO corporate_action_reply (id, type, year, received_at, body) VALUES
      (7, 'stocksplit', NULL, '2026-12-23T01:40:00.000Z', '{"a":1}'),
      (9, 'rightissue', 2025, '2026-12-23T01:41:00.000Z', '{"b":2}');
    INSERT INTO corporate_action
      (code, kind, ex_date, old_shares, new_shares, exercise_price, status,
       factor, factor_basis, source, resolved_by, stockbit_id, confirmed_at,
       confirmed_id) VALUES
      ('RMKE', 'split', '2026-07-17', 1, 5, NULL, 'applied', 0.2, 'terms',
       '7', NULL, '5001', '2026-12-23T01:40:00.000Z', 7),
      ('BMAS', 'rights_issue', '2026-11-24', 655, 104, 350, 'dismissed', NULL,
       NULL, '9', 'admin@example.com', '11500', '2026-12-23T01:41:00.000Z', 9);
  `)
  const rows = (table: string) =>
    database.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
  const was = {
    replies: rows("corporate_action_reply"),
    actions: rows("corporate_action"),
  }
  database.exec(migration)
  return { database, rows, was }
}

describe("the migration that adds bonus shares", () => {
  it("keeps every reply and every action, an admin's resolution too", () => {
    const { rows, was } = setup()
    assert.lengthOf(was.replies, 2)
    assert.lengthOf(was.actions, 2)
    assert.deepEqual(rows("corporate_action_reply"), was.replies)
    assert.deepEqual(
      rows("corporate_action"),
      was.actions.map((action) => ({ ...action, paid_on: null }))
    )
  })

  it("takes bonus shares with their payout day, and no other kind's", () => {
    const { database } = setup()
    database.exec(
      "INSERT INTO corporate_action_reply (type, received_at, body) VALUES ('bonus', '2027-01-04Z', '{}')"
    )
    const insert = database.prepare(
      "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, status, source, paid_on) VALUES ('SPMA', ?, '2026-07-09', 100, 30, 'held', '10', ?)"
    )
    insert.run("bonus", "2026-07-30")
    assert.throws(() => insert.run("split", "2026-07-30"), /CHECK/)
    database.exec("DELETE FROM corporate_action WHERE kind = 'bonus'")
    assert.throws(() => insert.run("bonus", null), /CHECK/)
  })

  it("still refuses a changed or removed reply, and a second row of one Stockbit id", () => {
    const { database } = setup()
    for (const sql of [
      "UPDATE corporate_action_reply SET body = '{}'",
      "DELETE FROM corporate_action_reply",
    ])
      assert.throws(() => database.exec(sql), /never/)
    assert.throws(
      () =>
        database.exec(
          "INSERT INTO corporate_action (code, kind, ex_date, old_shares, new_shares, status, source, stockbit_id) VALUES ('RMKE', 'split', '2026-07-20', 1, 5, 'held', '7', '5001')"
        ),
      /UNIQUE/
    )
  })
})
