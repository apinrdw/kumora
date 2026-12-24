// The Disclosure list (GLOSSARY.md) as the index answers it: each filter
// alone and combined, keyset paging both ways, and the reads it makes.
import { assert, describe, it } from "@effect/vitest"
import { DateTime, Effect, Schema } from "effect"

import { CATEGORY_RULES } from "@/server/disclosures/disclosure-category"
import {
  type DisclosureListPage,
  disclosureList,
  LIST_PAGE,
} from "@/server/disclosures/disclosure-list"
import { fillFields } from "@/server/disclosures/disclosure-index"
import {
  DisclosureKey,
  publishDateOf,
  Revision,
} from "@/server/disclosures/key"
import {
  DisclosureListSearch,
  parseDisclosureListSearch,
} from "@/lib/disclosure-list-search"

import { MIGRATIONS, memoryArchiveDb } from "../archive/memory-archive-db.ts"
import { memoryHoldingsDb } from "../holdings/memory-holdings-db.ts"
import { memoryD1 } from "../memory-d1.ts"

const NOW = DateTime.makeUnsafe("2026-11-26T03:00:00Z")

// A search as the URL has it.
type Search = typeof DisclosureListSearch.Encoded
const decodeSearch = Schema.decodeUnknownEffect(DisclosureListSearch)

interface Seeded {
  readonly key: string
  // Both versions unless said: "en" alone is an English-only disclosure.
  readonly languages?: ReadonlyArray<"id" | "en">
  readonly stockCode?: string | null
  readonly title?: string | null
  // "read" unless said; null is a version whose fields aren't read yet.
  readonly fields?: "read" | "unreadable" | null
  // Null is Not categorized yet.
  readonly category?: string | null
  readonly rules?: number
}

const listWorld = () => {
  const db = memoryArchiveDb()
  const version = db.database.prepare(
    "INSERT INTO disclosure_version (disclosure_key, language, day, " +
      "object_key, stored_at, stock_code, title, fields, category, " +
      "category_rules) VALUES (?, ?, ?, 'x', 'y', ?, ?, ?, ?, ?)"
  )
  const attachment = db.database.prepare(
    "INSERT INTO disclosure_attachment (disclosure_key, path, day, " +
      "object_key, is_main, stored_at, first_failed_at, last_status, " +
      "unavailable_at, storage_first_failed_at) " +
      "VALUES (?, ?, ?, 'x', ?, ?, ?, ?, ?, ?)"
  )
  const seed = (...disclosures: ReadonlyArray<Seeded>) => {
    for (const each of disclosures) {
      const day = publishDateOf(each.key)
      for (const language of each.languages ?? ["id", "en"]) {
        const id = language === "id"
        const fields = each.fields === undefined ? "read" : each.fields
        const category =
          each.category === undefined ? "periodic-report" : each.category
        version.run(
          each.key,
          language,
          day,
          id ? (each.stockCode ?? null) : null,
          id && fields === "read" ? (each.title ?? `Title ${each.key}`) : null,
          id ? fields : null,
          id ? category : null,
          id && category !== null ? (each.rules ?? CATEGORY_RULES) : 0
        )
      }
    }
  }
  const seedAttachment = (
    key: string,
    path: string,
    state: {
      readonly main?: boolean
      readonly storedAt?: string
      readonly firstFailedAt?: string
      readonly lastStatus?: number
      readonly unavailableAt?: string
      readonly storageFirstFailedAt?: string
    } = {}
  ) =>
    attachment.run(
      key,
      path,
      publishDateOf(key),
      state.main === undefined ? null : Number(state.main),
      state.storedAt ?? null,
      state.firstFailedAt ?? null,
      state.lastStatus ?? null,
      state.unavailableAt ?? null,
      state.storageFirstFailedAt ?? null
    )
  const list = (search: Search = {}) =>
    decodeSearch(search).pipe(
      Effect.flatMap((decoded) => disclosureList(decoded, NOW)),
      Effect.provide([db.layer, memoryHoldingsDb().layer])
    )
  return { db, seed, seedAttachment, list }
}

// Throws unless the title search's index holds disclosure_title's titles
// and nothing else (FTS5's integrity-check against its content).
const indexHoldsItsTitles = (db: ReturnType<typeof listWorld>["db"]) =>
  db.database.exec(
    "INSERT INTO disclosure_title_search (disclosure_title_search, rank) " +
      "VALUES ('integrity-check', 1)"
  )

const keysOf = (page: DisclosureListPage) => page.rows.map((row) => row.key)

// The nth disclosure of 10 November 2026, a second apart from 08:00 WIB,
// the later the newer.
const nth = (n: number) =>
  `2026111008${String(Math.floor(n / 60)).padStart(2, "0")}${String(n % 60).padStart(2, "0")}-D/${n}`

// Every page from the newest, going older, then back newer from the oldest.
const walk = Effect.fnUntraced(function* (
  list: ReturnType<typeof listWorld>["list"],
  search: Search
) {
  const older: Array<ReadonlyArray<string>> = []
  let page = yield* list(search)
  older.push(keysOf(page))
  assert.isNull(page.newer)
  while (page.older !== null) {
    page = yield* list({ ...search, older: page.older })
    older.push(keysOf(page))
  }
  const newer: Array<ReadonlyArray<string>> = [keysOf(page)]
  while (page.newer !== null) {
    page = yield* list({ ...search, newer: page.newer })
    newer.push(keysOf(page))
  }
  return { older, newer: newer.reverse() }
})

describe("the Disclosure list", () => {
  it.effect("lists each disclosure once, newest first", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(
        { key: nth(1), stockCode: "BBCA" },
        { key: nth(3), languages: ["en"] },
        { key: nth(2), languages: ["id"], stockCode: "ASII" }
      )

      const page = yield* list()

      assert.deepStrictEqual(keysOf(page), [nth(3), nth(2), nth(1)])
      assert.deepStrictEqual(
        page.rows.map(({ englishOnly, stockCode }) => ({
          englishOnly,
          stockCode,
        })),
        [
          { englishOnly: true, stockCode: null },
          { englishOnly: false, stockCode: "ASII" },
          { englishOnly: false, stockCode: "BBCA" },
        ]
      )
      assert.deepStrictEqual(
        page.rows[2]?.publishedAt,
        "2026-11-10T01:00:01.000Z"
      )
      assert.isNull(page.older)
      assert.isNull(page.newer)
      // Not filtered by a category alone.
      assert.isNull(page.total)
    })
  )

  it.effect("pages 50 at a time both ways, skipping and repeating none", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      const all = Array.from({ length: 2 * LIST_PAGE + 7 }, (_, n) => nth(n))
      seed(...all.map((key) => ({ key })))
      const newestFirst = [...all].reverse()

      const { older, newer } = yield* walk(list, {})

      assert.deepStrictEqual(
        older.map((keys) => keys.length),
        [LIST_PAGE, LIST_PAGE, 7]
      )
      assert.deepStrictEqual(older.flat(), newestFirst)
      // Back from the oldest page, the same pages.
      assert.deepStrictEqual(newer, older)
    })
  )

  it.effect("shows the title's state and the older rules' mark", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(
        { key: nth(1), title: "Laporan Bulanan", category: "periodic-report" },
        { key: nth(2), fields: null, category: null },
        { key: nth(3), fields: "unreadable", category: "uncategorized" },
        {
          key: nth(4),
          title: "Ralat",
          category: "public-expose",
          rules: CATEGORY_RULES - 1,
        }
      )

      const page = yield* list()

      assert.deepStrictEqual(
        page.rows.map(({ title, fields, category, olderRules }) => ({
          title,
          fields,
          category,
          olderRules,
        })),
        [
          {
            title: "Ralat",
            fields: "read",
            category: "public-expose",
            olderRules: true,
          },
          {
            title: null,
            fields: "unreadable",
            category: "uncategorized",
            olderRules: false,
          },
          { title: null, fields: null, category: null, olderRules: false },
          {
            title: "Laporan Bulanan",
            fields: "read",
            category: "periodic-report",
            olderRules: false,
          },
        ]
      )
    })
  )
})

describe("a category filter", () => {
  it.effect("lists only that category, with its total", () =>
    Effect.gen(function* () {
      const { db, seed, list } = listWorld()
      seed(
        { key: nth(1), category: "public-expose" },
        { key: nth(2), category: "periodic-report" },
        { key: nth(3), category: "public-expose", rules: CATEGORY_RULES - 1 },
        { key: nth(4), languages: ["en"] }
      )

      const page = yield* list({ category: "public-expose" })

      assert.deepStrictEqual(keysOf(page), [nth(3), nth(1)])
      assert.isTrue(page.rows[0]?.olderRules)
      // The count the triggers keep.
      assert.strictEqual(
        page.total,
        (
          db.database
            .prepare(
              "SELECT disclosures FROM disclosure_category_count WHERE category = ?"
            )
            .get("public-expose") as { disclosures: number }
        ).disclosures
      )
      assert.strictEqual(page.total, 2)
    })
  )

  it.effect(
    "Uncategorized holds the decided ones and the English-only, in key order across pages",
    () =>
      Effect.gen(function* () {
        const { seed, list } = listWorld()
        const all = Array.from({ length: 2 * LIST_PAGE + 30 }, (_, n) => nth(n))
        seed(
          ...all.map((key, n): Seeded =>
            n % 3 === 0
              ? { key, languages: ["en"] }
              : n % 3 === 1
                ? { key, category: "uncategorized" }
                : { key, category: null }
          )
        )
        const uncategorized = all.filter((_, n) => n % 3 !== 2).reverse()

        const { older, newer } = yield* walk(list, {
          category: "uncategorized",
        })

        assert.deepStrictEqual(older.flat(), uncategorized)
        assert.deepStrictEqual(
          older.map((keys) => keys.length),
          [LIST_PAGE, uncategorized.length - LIST_PAGE]
        )
        assert.deepStrictEqual(newer, older)
      })
  )

  it.effect(
    "Not categorized yet holds those never given a category alone, counted in the banner",
    () =>
      Effect.gen(function* () {
        const { seed, list } = listWorld()
        seed(
          { key: nth(1), category: null, fields: null },
          { key: nth(2), category: "uncategorized" },
          { key: nth(3), languages: ["en"] },
          { key: nth(4), category: null }
        )

        const page = yield* list({ category: "not-categorized-yet" })

        assert.deepStrictEqual(keysOf(page), [nth(4), nth(1)])
        assert.strictEqual(page.total, 2)
        assert.strictEqual(page.notCategorizedYet, 2)
        assert.strictEqual((yield* list()).notCategorizedYet, 2)
      })
  )

  it.effect("takes a retired category, offered while any is stored", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(
        { key: nth(1), category: "old-kind", rules: CATEGORY_RULES - 1 },
        { key: nth(2), category: "public-expose" }
      )

      const page = yield* list({ category: "old-kind" })

      assert.deepStrictEqual(keysOf(page), [nth(1)])
      assert.deepStrictEqual(page.retired, ["old-kind"])
    })
  )
})

describe("the stock and day filters", () => {
  const stocks = (): ReadonlyArray<Seeded> => [
    { key: "20261109090000-A/1", stockCode: "BBCA", category: "public-expose" },
    {
      key: "20261110090000-A/2",
      stockCode: "BBCA",
      category: "periodic-report",
    },
    {
      key: "20261110100000-A/3",
      stockCode: "BBCA-W",
      category: "public-expose",
    },
    { key: "20261111090000-A/4", stockCode: "ASII", category: "public-expose" },
    { key: "20261111235959-A/5", stockCode: "BBCA", category: "public-expose" },
    { key: "20261112000000-A/6", stockCode: "BBCA", category: "public-expose" },
    { key: "20261111120000-A/7", languages: ["en"] },
  ]

  it.effect("a stock code matches exactly", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(...stocks())

      const page = yield* list({ stockCode: "BBCA" })

      assert.deepStrictEqual(keysOf(page), [
        "20261112000000-A/6",
        "20261111235959-A/5",
        "20261110090000-A/2",
        "20261109090000-A/1",
      ])
      assert.isNull(page.total)
    })
  )

  it.effect("a day range takes its first and last WIB days whole", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(...stocks())

      const page = yield* list({ from: "2026-11-10", through: "2026-11-11" })

      assert.deepStrictEqual(keysOf(page), [
        "20261111235959-A/5",
        "20261111120000-A/7",
        "20261111090000-A/4",
        "20261110100000-A/3",
        "20261110090000-A/2",
      ])
      assert.deepStrictEqual(keysOf(yield* list({ from: "2026-11-12" })), [
        "20261112000000-A/6",
      ])
      assert.deepStrictEqual(keysOf(yield* list({ through: "2026-11-09" })), [
        "20261109090000-A/1",
      ])
    })
  )

  it.effect("every filter combines, and no total shows", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(...stocks())

      const page = yield* list({
        category: "public-expose",
        stockCode: "BBCA",
        from: "2026-11-10",
        through: "2026-11-11",
      })

      assert.deepStrictEqual(keysOf(page), ["20261111235959-A/5"])
      assert.isNull(page.total)
      assert.deepStrictEqual(
        keysOf(yield* list({ category: "uncategorized", from: "2026-11-11" })),
        ["20261111120000-A/7"]
      )
      // An English-only disclosure names no stock.
      assert.deepStrictEqual(
        keysOf(yield* list({ category: "uncategorized", stockCode: "BBCA" })),
        []
      )
    })
  )

  it.effect("a filtered list pages both ways too", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      const all = Array.from({ length: 2 * LIST_PAGE + 3 }, (_, n) => nth(n))
      seed(
        ...all.map((key, n): Seeded => ({
          key,
          stockCode: n % 2 === 0 ? "BBCA" : "ASII",
          category: n % 4 < 2 ? "public-expose" : "periodic-report",
        }))
      )
      const search = { stockCode: "BBCA", category: "public-expose" }

      const { older, newer } = yield* walk(list, search)

      assert.deepStrictEqual(
        older.flat(),
        all.filter((_, n) => n % 4 === 0).reverse()
      )
      assert.deepStrictEqual(newer, older)
    })
  )
})

describe("a row's attachments", () => {
  it.effect("list the main one first, each with its state", () =>
    Effect.gen(function* () {
      const { seed, seedAttachment, list } = listWorld()
      const key = nth(1)
      seed({ key })
      const longAgo = "2026-11-20T00:00:00.000Z"
      const lately = "2026-11-26T02:00:00.000Z"
      seedAttachment(key, "/a-stored.pdf", { storedAt: lately, main: false })
      seedAttachment(key, "/b-waiting.pdf", { firstFailedAt: lately })
      seedAttachment(key, "/c-stuck.pdf", {
        firstFailedAt: longAgo,
        lastStatus: 503,
      })
      seedAttachment(key, "/d-storing-stuck.pdf", {
        storageFirstFailedAt: longAgo,
      })
      seedAttachment(key, "/e-unavailable.pdf", {
        firstFailedAt: longAgo,
        lastStatus: 503,
        unavailableAt: lately,
      })
      seedAttachment(key, "/f-not-found.pdf", {
        firstFailedAt: longAgo,
        lastStatus: 404,
        unavailableAt: lately,
      })
      seedAttachment(key, "/g-not-found-yet.pdf", {
        firstFailedAt: longAgo,
        lastStatus: 404,
      })
      seedAttachment(key, "/z-main.pdf", { storedAt: lately, main: true })

      const [row] = (yield* list()).rows

      assert.deepStrictEqual(row?.attachments, [
        { path: "/z-main.pdf", main: true, state: "stored" },
        { path: "/a-stored.pdf", main: false, state: "stored" },
        { path: "/b-waiting.pdf", main: false, state: "waiting" },
        { path: "/c-stuck.pdf", main: false, state: "stuck" },
        { path: "/d-storing-stuck.pdf", main: false, state: "stuck" },
        { path: "/e-unavailable.pdf", main: false, state: "unavailable" },
        { path: "/f-not-found.pdf", main: false, state: "not-found" },
        { path: "/g-not-found-yet.pdf", main: false, state: "not-found" },
      ])
    })
  )
})

describe("a revised disclosure", () => {
  it.effect(
    "shows its current revisions' files, marked revised, and each earlier revision's files",
    () =>
      Effect.gen(function* () {
        const { db, seed, seedAttachment, list } = listWorld()
        const key = nth(2)
        const unrevised = nth(1)
        seed({ key, title: "Pengumuman (A)" }, { key: unrevised })
        const lately = "2026-11-26T02:00:00.000Z"
        seedAttachment(key, "/old.pdf", { storedAt: lately, main: true })
        seedAttachment(key, "/lamp.pdf", { main: false })
        seedAttachment(key, "/new.pdf", { storedAt: lately, main: true })
        seedAttachment(key, "/en-only.pdf", { storedAt: lately })
        seedAttachment(unrevised, "/u.pdf", { storedAt: lately, main: true })
        const revise = db.database.prepare(
          "UPDATE disclosure_version SET revision = 2, paths = ? " +
            "WHERE disclosure_key = ? AND language = ?"
        )
        revise.run(JSON.stringify(["/lamp.pdf", "/new.pdf"]), key, "id")
        revise.run(JSON.stringify(["/en-only.pdf", "/new.pdf"]), key, "en")
        const superseded = db.database.prepare(
          "INSERT INTO disclosure_revision (disclosure_key, language, " +
            "revision, object_key, stored_at, run_id, title, paths, digest, " +
            "superseded_at) VALUES (?, ?, 1, 'x', 'y', 'r', ?, ?, 'd', 'z')"
        )
        superseded.run(
          key,
          "id",
          "Pengumuman",
          JSON.stringify(["/lamp.pdf", "/old.pdf"])
        )
        superseded.run(key, "en", null, JSON.stringify(["/old.pdf"]))

        const [row, other] = (yield* list()).rows

        assert.strictEqual(row?.title, "Pengumuman (A)")
        assert.isTrue(row?.revised)
        assert.deepStrictEqual(row?.attachments, [
          { path: "/new.pdf", main: true, state: "stored" },
          { path: "/en-only.pdf", main: false, state: "stored" },
          { path: "/lamp.pdf", main: false, state: "waiting" },
        ])
        assert.deepStrictEqual(row?.revisions, [
          {
            language: "id",
            revision: Revision.make(1),
            title: "Pengumuman",
            attachments: [
              { path: "/old.pdf", main: true, state: "stored" },
              { path: "/lamp.pdf", main: false, state: "waiting" },
            ],
          },
          {
            language: "en",
            revision: Revision.make(1),
            title: null,
            attachments: [{ path: "/old.pdf", main: true, state: "stored" }],
          },
        ])
        // One never revised lists every attachment, its paths unread.
        assert.isFalse(other?.revised)
        assert.deepStrictEqual(other?.revisions, [])
        assert.deepStrictEqual(other?.attachments, [
          { path: "/u.pdf", main: true, state: "stored" },
        ])
      })
  )
})

describe("a revised disclosure whose English version's paths are unread", () => {
  it.effect("shows none of an earlier revision's files as current", () =>
    Effect.gen(function* () {
      const { db, seed, seedAttachment, list } = listWorld()
      const key = nth(1)
      seed({ key, title: "Pengumuman (A)" })
      const lately = "2026-11-26T02:00:00.000Z"
      seedAttachment(key, "/old.pdf", { storedAt: lately, main: false })
      seedAttachment(key, "/new.pdf", { storedAt: lately, main: true })
      db.database
        .prepare(
          "UPDATE disclosure_version SET revision = 2, paths = ? " +
            "WHERE disclosure_key = ? AND language = 'id'"
        )
        .run(JSON.stringify(["/new.pdf"]), key)
      db.database
        .prepare(
          "UPDATE disclosure_version SET paths = NULL " +
            "WHERE disclosure_key = ? AND language = 'en'"
        )
        .run(key)
      db.database
        .prepare(
          "INSERT INTO disclosure_revision (disclosure_key, language, " +
            "revision, object_key, stored_at, run_id, title, paths, digest, " +
            "superseded_at) VALUES (?, 'id', 1, 'x', 'y', 'r', ?, ?, 'd', 'z')"
        )
        .run(key, "Pengumuman", JSON.stringify(["/old.pdf"]))

      const [row] = (yield* list()).rows

      assert.deepStrictEqual(row?.attachments, [
        { path: "/new.pdf", main: true, state: "stored" },
      ])
    })
  )
})

describe("the list's reads", () => {
  // Each statement's plan as SQLite would run it on the index.
  const plansOf = (db: ReturnType<typeof listWorld>["db"], sent: number) =>
    db.statements.slice(sent).map(({ sql, params }) => ({
      sql,
      plan: db.database
        .prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .all(...(params as Array<string | number>))
        .map(({ detail }) => String(detail)),
    }))

  for (const [name, search, index] of [
    [
      "a category",
      { category: "public-expose", older: nth(5) },
      "disclosure_version_category_key",
    ],
    [
      "Not categorized yet",
      { category: "not-categorized-yet", newer: nth(5) },
      "disclosure_version_category_key",
    ],
    [
      "a stock",
      { stockCode: "BBCA", newer: nth(5) },
      "disclosure_version_stock_key",
    ],
    [
      "a stock and a day range",
      { stockCode: "BBCA", from: "2026-11-01", through: "2026-11-10" },
      "disclosure_version_stock_key",
    ],
  ] as const)
    it.effect(`by ${name} take its index in key order, scanning none`, () =>
      Effect.gen(function* () {
        const { db, seed, list } = listWorld()
        seed(
          ...Array.from({ length: 20 }, (_, n): Seeded => ({
            key: nth(n),
            stockCode: n % 2 === 0 ? "BBCA" : "ASII",
            category: n % 3 === 0 ? null : "public-expose",
          }))
        )
        db.database.exec("ANALYZE")
        const sent = db.statements.length

        yield* list(search)

        const rows = plansOf(db, sent).find(({ sql }) =>
          sql.includes("ORDER BY v.disclosure_key")
        )
        assert.isDefined(rows)
        assert.isTrue(
          rows.plan.some((step) => step.includes(index)),
          rows.plan.join("\n")
        )
        for (const { sql, plan } of plansOf(db, sent))
          for (const step of plan)
            if (
              /SCAN disclosure_(version|attachment)\b/.test(step) ||
              step.includes("TEMP B-TREE")
            )
              assert.fail(`${sql}: ${step}`)
      })
    )
})

describe("a title search's read", () => {
  for (const search of [
    { title: "title" },
    { title: "title", stockCode: "BBCA", category: "public-expose" },
    { title: "title", from: "2026-11-10", older: nth(15) },
  ] as const)
    it.effect(
      `${JSON.stringify(search)} starts at the trigram index's matches, scanning no version`,
      () =>
        Effect.gen(function* () {
          const { db, seed, list } = listWorld()
          seed(
            ...Array.from({ length: 20 }, (_, n): Seeded => ({
              key: nth(n),
              stockCode: n % 2 === 0 ? "BBCA" : "ASII",
              category: "public-expose",
            }))
          )
          db.database.exec("ANALYZE")
          const sent = db.statements.length

          yield* list(search)

          const [rows, ...others] = db.statements
            .slice(sent)
            .filter(({ sql }) => sql.includes("MATCH"))
          assert.isDefined(rows)
          assert.lengthOf(others, 0)
          const plan = db.database
            .prepare(`EXPLAIN QUERY PLAN ${rows.sql}`)
            .all(...(rows.params as Array<string | number>))
            .map(({ detail }) => String(detail))
          assert.match(
            plan[0] ?? "",
            /^SCAN disclosure_title_search VIRTUAL TABLE/,
            plan.join("\n")
          )
          for (const step of plan.slice(1))
            assert.match(
              step,
              /^(SEARCH|USE TEMP B-TREE FOR ORDER BY)/,
              plan.join("\n")
            )
        })
    )
})

describe("the unfiltered and Uncategorized reads", () => {
  for (const search of [{}, { category: "uncategorized" }] as const)
    it.effect(
      `${JSON.stringify(search)} read the primary key in key order, sorting nothing`,
      () =>
        Effect.gen(function* () {
          const { db, seed, list } = listWorld()
          seed(
            ...Array.from({ length: 20 }, (_, n): Seeded => ({
              key: nth(n),
              languages: n % 4 === 0 ? ["en"] : ["id", "en"],
              category: n % 2 === 0 ? "uncategorized" : "public-expose",
            }))
          )
          db.database.exec("ANALYZE")
          const sent = db.statements.length

          yield* list({ ...search, older: nth(15) })

          for (const { sql, params } of db.statements.slice(sent))
            for (const { detail } of db.database
              .prepare(`EXPLAIN QUERY PLAN ${sql}`)
              .all(...(params as Array<string | number>)))
              if (String(detail).includes("TEMP B-TREE"))
                assert.fail(`${sql}: ${String(detail)}`)
        })
    )
})

describe("a title search", () => {
  it.effect("matches any part of a word, case ignored", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(
        { key: nth(1), title: "Laporan Kepemilikan Saham" },
        { key: nth(2), title: "Penyampaian Bukti Iklan" },
        { key: nth(3), title: "PERUBAHAN KEPEMILIKAN" },
        { key: nth(4), fields: null },
        { key: nth(5), languages: ["en"] }
      )

      assert.deepStrictEqual(keysOf(yield* list({ title: "pemilik" })), [
        nth(3),
        nth(1),
      ])
      assert.deepStrictEqual(keysOf(yield* list({ title: "IKLAN" })), [nth(2)])
      // Across words, spaces and all.
      assert.deepStrictEqual(keysOf(yield* list({ title: "n kep" })), [
        nth(3),
        nth(1),
      ])
      assert.deepStrictEqual(keysOf(yield* list({ title: "dividen" })), [])
    })
  )

  it.effect("takes each character as typed, FTS5's syntax included", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed(
        { key: nth(1), title: 'Ralat "Laporan" Tahunan' },
        { key: nth(2), title: "Saham AND Obligasi" },
        { key: nth(3), title: "Saham dan Obligasi" },
        { key: nth(4), title: "Dividen* Tunai: 50%" }
      )

      assert.deepStrictEqual(keysOf(yield* list({ title: '"Laporan"' })), [
        nth(1),
      ])
      assert.deepStrictEqual(keysOf(yield* list({ title: "and obl" })), [
        nth(2),
      ])
      assert.deepStrictEqual(keysOf(yield* list({ title: "n* tunai:" })), [
        nth(4),
      ])
      assert.deepStrictEqual(keysOf(yield* list({ title: "NEAR(" })), [])
    })
  )

  it.effect(
    "combines with a category, a stock and a day range, with no total",
    () =>
      Effect.gen(function* () {
        const { seed, list } = listWorld()
        const seeded = (
          key: string,
          stockCode: string,
          category: string,
          title: string
        ): Seeded => ({ key, stockCode, category, title })
        seed(
          seeded(
            "20261109090000-T/1",
            "BBCA",
            "public-expose",
            "Paparan Publik"
          ),
          seeded(
            "20261110090000-T/2",
            "BBCA",
            "public-expose",
            "Paparan Publik"
          ),
          seeded(
            "20261110100000-T/3",
            "ASII",
            "public-expose",
            "Paparan Publik"
          ),
          seeded(
            "20261110110000-T/4",
            "BBCA",
            "periodic-report",
            "Paparan Publik"
          ),
          seeded(
            "20261110120000-T/5",
            "BBCA",
            "public-expose",
            "Laporan Bulanan"
          ),
          seeded(
            "20261111090000-T/6",
            "BBCA",
            "public-expose",
            "Paparan Publik"
          )
        )

        const page = yield* list({
          title: "paparan",
          category: "public-expose",
          stockCode: "BBCA",
          from: "2026-11-10",
          through: "2026-11-10",
        })

        assert.deepStrictEqual(keysOf(page), ["20261110090000-T/2"])
        assert.isNull(page.total)
        assert.isNull(
          (yield* list({ title: "paparan", category: "public-expose" })).total
        )
        // An English-only disclosure has no title to match.
        assert.deepStrictEqual(
          keysOf(yield* list({ title: "paparan", category: "uncategorized" })),
          []
        )
      })
  )

  it.effect("pages over its matches both ways", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      // 53 match: every third.
      const all = Array.from({ length: 3 * LIST_PAGE + 9 }, (_, n) => nth(n))
      seed(
        ...all.map((key, n): Seeded =>
          n % 3 === 2
            ? { key, languages: ["en"] }
            : {
                key,
                title: n % 3 === 0 ? `Laporan Bulanan ${n}` : `Iklan ${n}`,
              }
        )
      )

      const { older, newer } = yield* walk(list, { title: "BULANAN" })

      assert.deepStrictEqual(
        older.flat(),
        all.filter((_, n) => n % 3 === 0).reverse()
      )
      assert.deepStrictEqual(
        older.map((keys) => keys.length),
        [LIST_PAGE, 3]
      )
      assert.deepStrictEqual(newer, older)
    })
  )

  it.effect(
    "finds a title once its fields are read, and by its new title only",
    () =>
      Effect.gen(function* () {
        const { db, seed, list } = listWorld()
        const key = DisclosureKey.make(nth(1))
        seed({ key, fields: null, category: null })
        const fill = (title: string) =>
          fillFields(key, {
            read: true,
            stockCode: "BBCA",
            title,
            formId: null,
            attachments: new Map(),
          }).pipe(Effect.provide(db.layer))

        assert.deepStrictEqual(keysOf(yield* list({ title: "rapat" })), [])
        yield* fill("Panggilan Rapat Umum")
        assert.deepStrictEqual(keysOf(yield* list({ title: "rapat" })), [key])
        yield* fill("Hasil Rapat Umum")
        assert.deepStrictEqual(keysOf(yield* list({ title: "panggil" })), [])
        assert.deepStrictEqual(keysOf(yield* list({ title: "hasil rap" })), [
          key,
        ])
        indexHoldsItsTitles(db)
      })
  )

  it.effect("needs 3 characters or more, spaces either side left out", () =>
    Effect.gen(function* () {
      const { seed, list } = listWorld()
      seed({ key: nth(1), title: "Laporan" })

      assert.isTrue(
        (yield* Effect.exit(list({ title: " la " }))).pipe(
          (exit) => exit._tag === "Failure"
        )
      )
      assert.deepStrictEqual(keysOf(yield* list({ title: " lap " })), [nth(1)])
      // A link with a shorter one still opens the list, unsearched.
      assert.deepStrictEqual(
        yield* parseDisclosureListSearch({ title: "la", stockCode: "bbca" }),
        {
          category: undefined,
          stockCode: "BBCA",
          title: undefined,
          from: undefined,
          through: undefined,
          older: undefined,
          newer: undefined,
        }
      )
    })
  )
})

describe("the title search's index", () => {
  const SEARCH = "0033_disclosure_title_search.sql"

  it.effect("forgets a version deleted", () =>
    Effect.gen(function* () {
      const { db, seed, list } = listWorld()
      seed({ key: nth(1), title: "Laporan Bulanan" })

      db.database
        .prepare("DELETE FROM disclosure_version WHERE disclosure_key = ?")
        .run(nth(1))

      assert.deepStrictEqual(keysOf(yield* list({ title: "bulanan" })), [])
      assert.strictEqual(
        db.database.prepare("SELECT count(*) AS n FROM disclosure_title").get()
          ?.n,
        0
      )
      indexHoldsItsTitles(db)
    })
  )

  it.effect("follows a version replaced whole, as a seed rewrites one", () =>
    Effect.gen(function* () {
      const { db, list } = listWorld()
      const replace = db.database.prepare(
        "INSERT OR REPLACE INTO disclosure_version (disclosure_key, language, " +
          "day, object_key, stored_at, title, fields) " +
          "VALUES (?, 'id', '2026-11-10', 'x', 'y', ?, 'read')"
      )
      replace.run(nth(1), "Panggilan Rapat")
      replace.run(nth(1), "Hasil Rapat")

      assert.deepStrictEqual(keysOf(yield* list({ title: "panggil" })), [])
      assert.deepStrictEqual(keysOf(yield* list({ title: "hasil" })), [nth(1)])
      indexHoldsItsTitles(db)
    })
  )

  it.effect("forgets a title replaced whole by a version with none", () =>
    Effect.gen(function* () {
      const { db, list } = listWorld()
      const replace = db.database.prepare(
        "INSERT OR REPLACE INTO disclosure_version (disclosure_key, language, " +
          "day, object_key, stored_at, title, fields) " +
          "VALUES (?, 'id', '2026-11-10', 'x', 'y', ?, ?)"
      )
      replace.run(nth(1), "Panggilan Rapat", "read")
      replace.run(nth(1), null, null)

      assert.deepStrictEqual(keysOf(yield* list({ title: "panggil" })), [])
      assert.strictEqual(
        db.database.prepare("SELECT count(*) AS n FROM disclosure_title").get()
          ?.n,
        0
      )
      indexHoldsItsTitles(db)
    })
  )

  it("is filled from every title stored before its migration", () => {
    const { database } = memoryD1(
      Object.fromEntries(
        Object.entries(MIGRATIONS).filter(
          ([name]) => name.split("/").at(-1)! < SEARCH
        )
      )
    )
    const version = database.prepare(
      "INSERT INTO disclosure_version " +
        "(disclosure_key, language, day, object_key, stored_at, title, fields) " +
        "VALUES (?, ?, '2026-11-24', 'x', 'y', ?, ?)"
    )
    version.run("20261124090000-A/1", "id", "Laporan Kepemilikan", "read")
    version.run("20261124090000-A/1", "en", null, null)
    version.run("20261124090000-B/2", "id", null, null)
    version.run("20261124090000-C/3", "id", "Iklan Kepemilikan", "read")
    const migration = Object.entries(MIGRATIONS).find(([name]) =>
      name.endsWith(`/${SEARCH}`)
    )?.[1]
    assert.isDefined(migration)

    database.exec(migration ?? "")

    assert.deepStrictEqual(
      database
        .prepare(
          "SELECT t.disclosure_key AS key FROM disclosure_title_search " +
            "JOIN disclosure_title AS t ON t.id = disclosure_title_search.rowid " +
            "WHERE disclosure_title_search MATCH '\"pemilik\"' ORDER BY key"
        )
        .all()
        .map(({ key }) => key),
      ["20261124090000-A/1", "20261124090000-C/3"]
    )
  })
})
