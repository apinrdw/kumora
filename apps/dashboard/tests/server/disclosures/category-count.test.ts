// disclosure_category_count, which the triggers of the archive migrations
// keep as versions are stored, decided and removed: after every change it
// holds what a full recount of the stored versions gives.
import type { DatabaseSync } from "node:sqlite"

import { assert, describe, it } from "@effect/vitest"

import { MIGRATIONS } from "../archive/memory-archive-db.ts"
import { memoryD1 } from "../memory-d1.ts"

type Language = "id" | "en"

// What a full recount of `database`'s stored versions gives: a disclosure
// counts once, under its Indonesian version's category, Not categorized yet
// while that version has none, and Uncategorized while only its English
// version is stored.
const recount = (database: DatabaseSync) => {
  const byKey = new Map<string, string>()
  for (const { disclosure_key, language, category } of database
    .prepare(
      "SELECT disclosure_key, language, category FROM disclosure_version"
    )
    .all()) {
    const key = String(disclosure_key)
    if (language === "id")
      byKey.set(
        key,
        category === null ? "not-categorized-yet" : String(category)
      )
    else if (!byKey.has(key)) byKey.set(key, "uncategorized")
  }
  const counts: Record<string, number> = {}
  for (const category of byKey.values())
    counts[category] = (counts[category] ?? 0) + 1
  return counts
}

const countWorld = () => {
  const { database } = memoryD1(MIGRATIONS)
  const add = (key: string, language: Language, category?: string) =>
    database
      .prepare(
        "INSERT INTO disclosure_version " +
          "(disclosure_key, language, day, object_key, stored_at, category) " +
          "VALUES (?, ?, '2026-11-24', ?, '2026-11-24T03:00:00.000Z', ?)"
      )
      .run(key, language, `${key}/${language}`, category ?? null)
  const decide = (key: string, category: string | null) =>
    database
      .prepare(
        "UPDATE disclosure_version SET category = ? " +
          "WHERE disclosure_key = ? AND language = 'id'"
      )
      .run(category, key)
  const remove = (key: string, language: Language) =>
    database
      .prepare(
        "DELETE FROM disclosure_version WHERE disclosure_key = ? AND language = ?"
      )
      .run(key, language)
  // The counts the table holds, a category with none left out.
  const counts = () =>
    Object.fromEntries(
      (
        database
          .prepare(
            "SELECT category, disclosures FROM disclosure_category_count " +
              "WHERE disclosures <> 0"
          )
          .all() as Array<{ category: string; disclosures: number }>
      ).map(({ category, disclosures }) => [category, disclosures])
    )
  const recounted = () => recount(database)
  return { add, decide, remove, counts, recounted }
}

describe("the count of each category's disclosures", () => {
  it("counts an Indonesian version not decided yet apart from Uncategorized, in either order of languages", () => {
    const w = countWorld()
    w.add("A", "id")
    w.add("A", "en")
    w.add("B", "en")
    assert.deepStrictEqual(w.counts(), {
      "not-categorized-yet": 1,
      uncategorized: 1,
    })
    w.add("B", "id")
    assert.deepStrictEqual(w.counts(), { "not-categorized-yet": 2 })
    assert.deepStrictEqual(w.counts(), w.recounted())
  })

  it("moves a disclosure as it is decided, decided as Uncategorized, and decided again", () => {
    const w = countWorld()
    w.add("A", "id")
    w.add("A", "en")
    w.add("B", "id")

    w.decide("A", "register-report")
    assert.deepStrictEqual(w.counts(), {
      "not-categorized-yet": 1,
      "register-report": 1,
    })
    w.decide("B", "uncategorized")
    assert.deepStrictEqual(w.counts(), {
      "register-report": 1,
      uncategorized: 1,
    })
    w.decide("A", "uncategorized")
    assert.deepStrictEqual(w.counts(), { uncategorized: 2 })
    w.decide("B", "uncategorized")
    w.decide("A", null)
    assert.deepStrictEqual(w.counts(), {
      "not-categorized-yet": 1,
      uncategorized: 1,
    })
    assert.deepStrictEqual(w.counts(), w.recounted())
  })

  it("takes a disclosure out as its versions are removed, back to Uncategorized while its English one stays", () => {
    const w = countWorld()
    w.add("A", "id")
    w.add("A", "en")
    w.add("B", "id", "fund-report")
    w.add("C", "en")

    w.remove("A", "id")
    assert.deepStrictEqual(w.counts(), {
      "fund-report": 1,
      uncategorized: 2,
    })
    w.remove("B", "id")
    w.remove("C", "en")
    w.remove("A", "en")
    assert.deepStrictEqual(w.counts(), {})
  })

  it("equals a full recount after every change of a long mixed run", () => {
    const w = countWorld()
    const categories = [null, "uncategorized", "register-report", "fund-report"]
    // A fixed linear congruential sequence, so a failure reruns as it ran.
    let seed = 1134
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31
      return seed % n
    }
    const stored = new Set<string>()
    for (let step = 0; step < 600; step += 1) {
      const key = `K${next(12)}`
      const language: Language = next(2) === 0 ? "id" : "en"
      const at = `${key}/${language}`
      const move = next(3)
      if (!stored.has(at)) {
        w.add(key, language, categories[next(4)] ?? undefined)
        stored.add(at)
      } else if (move === 0) {
        w.remove(key, language)
        stored.delete(at)
      } else w.decide(key, categories[next(4)] ?? null)
      assert.deepStrictEqual(w.counts(), w.recounted(), `after step ${step}`)
    }
  })
})

const SPLIT = "0032_not_categorized_yet_count.sql"

describe("the migration that counts Not categorized yet apart from Uncategorized", () => {
  it("recounts every stored disclosure as a full recount does", () => {
    const { database } = memoryD1(
      Object.fromEntries(
        Object.entries(MIGRATIONS).filter(
          ([name]) => name.split("/").at(-1)! < SPLIT
        )
      )
    )
    const version = database.prepare(
      "INSERT INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at, category) " +
        "VALUES (?, ?, '2026-11-24', ?, '2026-11-24T03:00:00.000Z', ?)"
    )
    const seed: ReadonlyArray<[string, Language, string | null]> = [
      // Not decided yet, in both languages and in Indonesian alone.
      ["A", "id", null],
      ["A", "en", null],
      ["B", "id", null],
      // Decided as Uncategorized.
      ["C", "id", "uncategorized"],
      ["C", "en", null],
      // English alone.
      ["D", "en", null],
      ["E", "en", null],
      // Decided, and decided under rules that no longer have its category.
      ["F", "id", "register-report"],
      ["G", "id", "old-kind"],
    ]
    for (const [key, language, category] of seed)
      version.run(key, language, `${key}/${language}`, category)
    const recounted = recount(database)

    const split = Object.entries(MIGRATIONS).find(([name]) =>
      name.endsWith(`/${SPLIT}`)
    )?.[1]
    assert.isDefined(split)
    database.exec(split ?? "")

    const counts = Object.fromEntries(
      (
        database
          .prepare(
            "SELECT category, disclosures FROM disclosure_category_count"
          )
          .all() as Array<{ category: string; disclosures: number }>
      ).map(({ category, disclosures }) => [category, disclosures])
    )
    assert.deepStrictEqual(counts, {
      "not-categorized-yet": 2,
      uncategorized: 3,
      "register-report": 1,
      "old-kind": 1,
    })
    assert.deepStrictEqual(counts, recounted)
  })
})
