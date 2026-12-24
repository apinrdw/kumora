import { assert, describe, it } from "@effect/vitest"

import { MIGRATIONS } from "../archive/memory-archive-db.ts"
import { memoryD1 } from "../memory-d1.ts"

const CATEGORY = "0024_disclosure_category.sql"

const before = Object.fromEntries(
  Object.entries(MIGRATIONS).filter(
    ([name]) => name.split("/").at(-1)! < CATEGORY
  )
)

const category = Object.entries(MIGRATIONS).find(([name]) =>
  name.endsWith(`/${CATEGORY}`)
)?.[1]

describe("the migration that adds disclosure categories", () => {
  it("counts every disclosure stored before it as Uncategorized, and each with fields as on older rules", () => {
    const { database } = memoryD1(before)
    const version = database.prepare(
      "INSERT INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at, title, fields) " +
        "VALUES (?, ?, '2026-11-24', ?, '2026-11-24T03:00:00.000Z', ?, ?)"
    )
    // In both languages, with fields.
    version.run("20261124090000-A/1", "id", "a/id", "Lain-lain", "read")
    version.run("20261124090000-A/1", "en", "a/en", null, null)
    // Indonesian alone, its fields unreadable.
    version.run("20261124090000-B/2", "id", "b/id", null, "unreadable")
    // Indonesian alone, its fields not read yet.
    version.run("20261124090000-C/3", "id", "c/id", null, null)
    // English alone.
    version.run("20261124090000-D/4", "en", "d/en", null, null)

    assert.isDefined(category)
    database.exec(category ?? "")

    assert.deepStrictEqual(
      database
        .prepare("SELECT category, disclosures FROM disclosure_category_count")
        .all()
        .map((row) => ({ ...row })),
      [{ category: "uncategorized", disclosures: 4 }]
    )
    assert.deepStrictEqual(
      database
        .prepare(
          "SELECT disclosure_key FROM disclosure_version " +
            "WHERE language = 'id' AND fields IS NOT NULL AND category_rules < 1 " +
            "ORDER BY disclosure_key"
        )
        .all()
        .map(({ disclosure_key }) => disclosure_key),
      ["20261124090000-A/1", "20261124090000-B/2"]
    )
  })
})
