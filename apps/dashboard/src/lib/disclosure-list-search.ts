// What the Disclosure list (GLOSSARY.md), /admin/disclosures/list, asks
// for: its filters and its place, every one in the URL. Shared by the page
// and the server, so it holds no server code.
import { WibDate } from "@workspace/relay"
import { Effect, Schema, SchemaTransformation } from "effect"

import {
  NOT_CATEGORIZED_YET,
  StoredCategory,
} from "@/server/disclosures/disclosure-category"
import { DisclosureKey } from "@/server/disclosures/key"

import { field } from "./search-field"

// One disclosure category, a retired one among them, or Not categorized yet.
const ListCategory = Schema.Union([
  Schema.Literal(NOT_CATEGORIZED_YET),
  StoredCategory,
])
export type ListCategory = typeof ListCategory.Type

// Any code IDX names, a stock's, fund's, bond's or broker's, as IDX's
// Kode_Emiten has it: uppercase, so a typed `bbca` is BBCA.
const StockFilter = Schema.String.pipe(
  Schema.decode(SchemaTransformation.trim()),
  Schema.decode(SchemaTransformation.toUpperCase()),
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(40))
)

// Any part of an Indonesian title, case ignored. Trigram search needs 3
// characters or more.
export const TITLE_MIN = 3
const TitleFilter = Schema.String.pipe(
  Schema.decode(SchemaTransformation.trim()),
  Schema.check(Schema.isMinLength(TITLE_MIN), Schema.isMaxLength(200))
)

// Each is absent when unset; `older` and `newer` are the page of the
// disclosures older than that key, or newer, and at most one is set.
export const DisclosureListSearch = Schema.Struct({
  category: Schema.optional(ListCategory),
  stockCode: Schema.optional(StockFilter),
  title: Schema.optional(TitleFilter),
  // WIB days, each taken whole.
  from: Schema.optional(WibDate),
  through: Schema.optional(WibDate),
  older: Schema.optional(DisclosureKey),
  newer: Schema.optional(DisclosureKey),
})
export type DisclosureListSearch = typeof DisclosureListSearch.Type

// The search without its page: what a change of filter keeps.
export type DisclosureListFilter = Omit<DisclosureListSearch, "older" | "newer">

/** Keeps each search param that parses and drops the rest, so a stale link
 * still opens the list; a `newer` beside an `older` too. A dropped one is
 * set `undefined`: the router lays the parsed search over the raw one,
 * which would keep it. */
export const parseDisclosureListSearch = Effect.fnUntraced(function* (
  raw: Record<string, unknown>
): Effect.fn.Return<DisclosureListSearch> {
  const older = yield* field(DisclosureKey, raw.older)
  return {
    category: yield* field(ListCategory, raw.category),
    stockCode: yield* field(StockFilter, raw.stockCode),
    title: yield* field(TitleFilter, raw.title),
    from: yield* field(WibDate, raw.from),
    through: yield* field(WibDate, raw.through),
    older,
    newer:
      older === undefined ? yield* field(DisclosureKey, raw.newer) : undefined,
  }
})
