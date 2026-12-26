// Each disclosure's Disclosure category (GLOSSARY.md), as disclosure runs
// decide it and the admin page counts it. Which category a title is, is
// disclosure-category.test.ts's.
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { CATEGORIES_PER_RUN } from "@/server/disclosures/archive-run"
import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import { disclosureCategoriesRead } from "@/server/disclosures/disclosure-index"

import { readAlone } from "../archive/read-alone.ts"
import { keyOf, publish, type Published, replyOf } from "./fake-idx.ts"
import { world } from "./world.ts"

const REPORT: Published = {
  stamp: "20261110101500",
  number: "E009/BBCA/XI/26",
  files: ["lbre.pdf"],
  title: "Laporan Bulanan Registrasi Pemegang Efek",
}

const CORRECTION: Published = {
  stamp: "20261112091500",
  number: "E009/BBCA/XI/26-K",
  files: ["lbre_k.pdf"],
  title: "Laporan Bulanan Registrasi Pemegang Efek (KOREKSI)",
}

const EXPOSE: Published = {
  stamp: "20261110111500",
  number: "PE/1",
  files: ["pe.pdf"],
  title: "Laporan Hasil Public Expose - Tahunan",
  stock: "ASII",
}

const OWNERSHIP: Published = {
  stamp: "20261111111500",
  number: "OC/1",
  files: ["oc.pdf"],
  title:
    "Laporan Kepemilikan atau Setiap Perubahan Kepemilikan Saham Perusahaan Terbuka",
}

const categoriesWorld = () => {
  const w = world()
  // The page's counts, each category with any disclosure, largest first.
  const categories = () =>
    readAlone(disclosureCategoriesRead).pipe(Effect.provide(w.db.layer))
  // Each Indonesian version's category, by disclosure key.
  const categoryOf = (published: Published) =>
    (
      w.db.database
        .prepare(
          "SELECT category FROM disclosure_version " +
            "WHERE disclosure_key = ? AND language = 'id'"
        )
        .get(keyOf(published)) as { category: string | null } | undefined
    )?.category
  // The index as runs under the rules before these left it, each
  // Indonesian version decided as `category`.
  const olderRules = (category: string) =>
    w.db.database
      .prepare(
        "UPDATE disclosure_version SET category = ?, category_rules = ? " +
          "WHERE language = 'id'"
      )
      .run(category, CATEGORY_RULES - 1)
  return { ...w, categories, categoryOf, olderRules }
}

describe("a disclosure's category", () => {
  it.effect("is decided as a run stores the disclosure", () =>
    Effect.gen(function* () {
      const { idx, run, categories, categoryOf } = categoriesWorld()
      for (const published of [REPORT, CORRECTION, EXPOSE, OWNERSHIP])
        publish(idx, published)

      yield* run()

      assert.strictEqual(categoryOf(REPORT), "register-report")
      // A correction's is what it corrects.
      assert.strictEqual(categoryOf(CORRECTION), "register-report")
      assert.deepStrictEqual(yield* categories(), {
        categories: [
          { category: "register-report", disclosures: 2 },
          { category: "ownership-change", disclosures: 1 },
          { category: "public-expose", disclosures: 1 },
        ],
        olderRules: 0,
      })
    })
  )

  it.effect("is Uncategorized while only the English version is stored", () =>
    Effect.gen(function* () {
      const { idx, run, categories } = categoriesWorld()
      // Of a recent day, which the next run lists again.
      const expose = { ...EXPOSE, stamp: "20261124111500" }
      publish(idx, REPORT)
      publish(idx, expose, ["en"])

      yield* run()

      assert.deepStrictEqual((yield* categories()).categories, [
        { category: "register-report", disclosures: 1 },
        { category: "uncategorized", disclosures: 1 },
      ])

      idx.versions.id.push(replyOf(expose, "id"))
      yield* run()

      assert.deepStrictEqual((yield* categories()).categories, [
        { category: "public-expose", disclosures: 1 },
        { category: "register-report", disclosures: 1 },
      ])
    })
  )

  it.effect("is Uncategorized when the title can't be read", () =>
    Effect.gen(function* () {
      const { idx, run, categories } = categoriesWorld()
      publish(idx, REPORT)
      idx.versions.id.forEach((reply) => {
        delete reply.pengumuman["JudulPengumuman"]
      })

      yield* run()

      assert.deepStrictEqual(yield* categories(), {
        categories: [{ category: "uncategorized", disclosures: 1 }],
        olderRules: 0,
      })
    })
  )

  it.effect("is decided as the fields backfill fills a version", () =>
    Effect.gen(function* () {
      const { idx, db, run, categories, categoryOf } = categoriesWorld()
      publish(idx, OWNERSHIP)
      yield* run()
      // As a run before the fields left it.
      db.database.exec(
        "UPDATE disclosure_version SET title = NULL, fields = NULL, " +
          "category = NULL, category_rules = 0"
      )
      assert.deepStrictEqual(yield* categories(), {
        categories: [{ category: "not-categorized-yet", disclosures: 1 }],
        olderRules: 0,
      })

      yield* run()

      assert.strictEqual(categoryOf(OWNERSHIP), "ownership-change")
      assert.deepStrictEqual(yield* categories(), {
        categories: [{ category: "ownership-change", disclosures: 1 }],
        olderRules: 0,
      })
    })
  )
})

// Stores `count` Indonesian register-report versions of 2025 under the rules
// before these, decided as periodic reports, as runs before them left the
// index.
const seedOlder = ({ db }: ReturnType<typeof categoriesWorld>, count: number) =>
  db.database
    .prepare(
      "WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ? - 1) " +
        "INSERT INTO disclosure_version (disclosure_key, language, day, " +
        "object_key, stored_at, title, fields, category, category_rules) " +
        "SELECT '20250110090000-R/' || i, 'id', '2025-01-10', 'x/' || i, " +
        "'2025-01-10T03:00:00.000Z', " +
        "'Laporan Bulanan Registrasi Pemegang Efek', 'read', " +
        "'periodic-report', ? FROM n"
    )
    .run(count, CATEGORY_RULES - 1)

describe("disclosures decided under older rules", () => {
  it.effect(
    "are decided again, a bounded batch a run",
    () =>
      Effect.gen(function* () {
        const categorized = categoriesWorld()
        const { run, categories } = categorized
        seedOlder(categorized, 2 * CATEGORIES_PER_RUN + 1)
        assert.deepStrictEqual(yield* categories(), {
          categories: [
            {
              category: "periodic-report",
              disclosures: 2 * CATEGORIES_PER_RUN + 1,
            },
          ],
          olderRules: 2 * CATEGORIES_PER_RUN + 1,
        })

        yield* run()

        assert.deepStrictEqual(yield* categories(), {
          categories: [
            {
              category: "periodic-report",
              disclosures: CATEGORIES_PER_RUN + 1,
            },
            { category: "register-report", disclosures: CATEGORIES_PER_RUN },
          ],
          olderRules: CATEGORIES_PER_RUN + 1,
        })

        yield* run()
        yield* run()

        assert.deepStrictEqual(yield* categories(), {
          categories: [
            {
              category: "register-report",
              disclosures: 2 * CATEGORIES_PER_RUN + 1,
            },
          ],
          olderRules: 0,
        })
      }),
    { timeout: 30_000 }
  )

  it.effect("include those stored by runs, whatever they were decided as", () =>
    Effect.gen(function* () {
      const categorized = categoriesWorld()
      const { idx, run, categories, categoryOf, olderRules } = categorized
      for (const published of [REPORT, EXPOSE]) publish(idx, published)
      yield* run()
      olderRules("uncategorized")
      assert.strictEqual((yield* categories()).olderRules, 2)

      yield* run()

      assert.strictEqual(categoryOf(EXPOSE), "public-expose")
      assert.deepStrictEqual(yield* categories(), {
        categories: [
          { category: "public-expose", disclosures: 1 },
          { category: "register-report", disclosures: 1 },
        ],
        olderRules: 0,
      })
    })
  )

  it.effect("are left for the next run when the store is down", () =>
    Effect.gen(function* () {
      const categorized = categoriesWorld()
      const { idx, db, run, categories, olderRules } = categorized
      publish(idx, REPORT)
      yield* run()
      olderRules("uncategorized")
      db.failBatch = (sql) =>
        sql.some((each) => each.includes("category_rules = ?"))

      const result = yield* run()

      assert.strictEqual(result.outcome, "complete")
      db.failBatch = undefined
      assert.strictEqual((yield* categories()).olderRules, 1)
      yield* run()
      assert.strictEqual((yield* categories()).olderRules, 0)
    })
  )
})
