import { assert, describe, it } from "@effect/vitest"

import { MIGRATIONS } from "../archive/memory-archive-db.ts"
import { memoryD1 } from "../memory-d1.ts"

const REOPEN = "0014_disclosure_day_reopen_waiting.sql"

const before = Object.fromEntries(
  Object.entries(MIGRATIONS).filter(
    ([name]) => name.split("/").at(-1)! < REOPEN
  )
)

const reopen = Object.entries(MIGRATIONS).find(([name]) =>
  name.endsWith(`/${REOPEN}`)
)?.[1]

describe("the migration that reopens complete disclosure days", () => {
  it("reopens a complete day an attachment waits on, and no other", () => {
    const { database } = memoryD1(before)
    const day = database.prepare(
      "INSERT INTO disclosure_day (day, listed_at, complete_at) VALUES (?, ?, ?)"
    )
    day.run(
      "2026-04-07",
      "2026-12-04T16:01:12.139Z",
      "2026-12-04T17:16:50.169Z"
    )
    day.run(
      "2026-04-06",
      "2026-12-04T17:01:10.785Z",
      "2026-12-04T17:42:09.420Z"
    )
    day.run(
      "2026-04-05",
      "2026-12-04T17:30:36.791Z",
      "2026-12-04T17:42:09.420Z"
    )
    day.run("2026-04-04", "2026-12-04T17:30:39.786Z", null)
    const attachment = database.prepare(
      "INSERT INTO disclosure_attachment " +
        "(disclosure_key, path, day, object_key, stored_at, unavailable_at) " +
        "VALUES (?, ?, ?, ?, ?, ?)"
    )
    // Waits on a complete day: ITMA's, listed under 2026-04-03.
    attachment.run(
      "20260407173907-01/CS/ITMA/IV/2026",
      "/a.pdf",
      "2026-04-07",
      "k/a",
      null,
      null
    )
    // Stored, and unavailable: neither waits.
    attachment.run(
      "20260406090000-S/1",
      "/s.pdf",
      "2026-04-06",
      "k/s",
      "2026-12-04T17:01:00.000Z",
      null
    )
    attachment.run(
      "20260405090000-U/1",
      "/u.pdf",
      "2026-04-05",
      "k/u",
      null,
      "2026-12-11T00:00:00.000Z"
    )
    // Waits on a day that isn't complete.
    attachment.run(
      "20260404090000-W/1",
      "/w.pdf",
      "2026-04-04",
      "k/w",
      null,
      null
    )

    assert.isDefined(reopen)
    database.exec(reopen ?? "")

    assert.deepStrictEqual(
      database
        .prepare("SELECT day, complete_at FROM disclosure_day ORDER BY day")
        .all()
        .map((row) => ({ ...row })),
      [
        { day: "2026-04-04", complete_at: null },
        { day: "2026-04-05", complete_at: "2026-12-04T17:42:09.420Z" },
        { day: "2026-04-06", complete_at: "2026-12-04T17:42:09.420Z" },
        { day: "2026-04-07", complete_at: null },
      ]
    )
  })
})
