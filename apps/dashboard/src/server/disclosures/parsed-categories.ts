// Each Parsed category (GLOSSARY.md) and whether an admin has parsing on for
// it, in ArchiveDb's parsed_category
// (archive-migrations/0025_parsed_category.sql). Off, its scheduled parse run
// doesn't start and an admin can't start one; what was read stays. Turned on
// again, its next runs read what waits, as they read what no run read yet.
//
// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
import { DateTime, Effect, Schema } from "effect"

import { ArchiveDb } from "../archive/archive-db.ts"
import type { PageRead, Rows } from "../archive/page-read.ts"
import { decodeRows } from "../d1.ts"
import type { DisclosureCategory } from "./disclosure-category.ts"

// Each category with a parser, and whether parsing starts on for it before an
// admin sets it: the register report on, so nothing changed for it; a
// category whose parser ships later off, so nothing runs or spends before an
// admin chooses it. A new one is a line here, and no migration.
const PARSED_CATEGORIES = {
  "register-report": true,
} as const satisfies Partial<Record<DisclosureCategory, boolean>>

export const ParsedCategory = Schema.Literals(
  Object.keys(PARSED_CATEGORIES) as Array<keyof typeof PARSED_CATEGORIES>
)
export type ParsedCategory = typeof ParsedCategory.Type

const Parsing = Schema.Struct({
  category: ParsedCategory,
  parsing: Schema.Boolean,
})
export type Parsing = typeof Parsing.Type

const SetRow = Schema.Struct({
  category: Schema.String,
  parsing: Schema.Number,
})

const SELECT_SET = {
  sql: "SELECT category, parsing FROM parsed_category",
  params: [],
} as const

// Each parsed category, in PARSED_CATEGORIES' order, from the rows an admin
// set.
const parsingOf = Effect.fnUntraced(function* (rows: Rows) {
  const set = new Map(
    (yield* decodeRows(SetRow)(rows)).map(({ category, parsing }) => [
      category,
      parsing === 1,
    ])
  )
  return ParsedCategory.literals.map((category): Parsing => ({
    category,
    parsing: set.get(category) ?? PARSED_CATEGORIES[category],
  }))
})

// The parsed categories as a part of an admin page's read.
export const parsingRead = {
  kinds: [],
  statements: [SELECT_SET],
  read: ([rows = []]) => parsingOf(rows),
} satisfies PageRead<ReadonlyArray<Parsing>>

// Whether parsing is on for `category`.
export const isParsing = Effect.fnUntraced(function* (
  category: ParsedCategory
) {
  const [rows = []] = yield* (yield* ArchiveDb).batch([SELECT_SET])
  const all = yield* parsingOf(rows)
  return all.some((each) => each.category === category && each.parsing)
})

// Turns parsing on or off for `category`.
export const setParsing = Effect.fnUntraced(function* ({
  category,
  parsing,
}: Parsing) {
  yield* (yield* ArchiveDb).batch([
    {
      sql:
        "INSERT INTO parsed_category (category, parsing, set_at) " +
        "VALUES (?, ?, ?) ON CONFLICT (category) DO UPDATE SET " +
        "parsing = excluded.parsing, set_at = excluded.set_at",
      params: [
        category,
        parsing ? 1 : 0,
        DateTime.formatIso(yield* DateTime.now),
      ],
    },
  ])
})
