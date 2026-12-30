// What /investor-harbor reads from its URL (spec apinrdw/kumora#733, "Route"):
// the focus and the filters, each left out when absent, so a plain link opens
// the default stock's map. The map is of the latest trading day alone, and a
// URL naming another day is sent on without it (routes/_app/investor-harbor.tsx).
//
// Decision: Investor Harbor shows only the latest trading day
// (apps/dashboard/docs/adr/0189-investor-harbor-shows-only-the-latest-trading-day.md)
import { StockCode, type WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  CustodianId,
  HolderKey,
  type InvestorHarborQuery,
  isOneWord,
} from "@/domain/holdings"

import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

import type { Refocus } from "./investor-harbor-graph"
import { field } from "./search-field"

// At most one is set: the map has one focus.
export interface InvestorHarborSearch {
  // The focus stock.
  readonly stock?: StockCode | undefined
  // The focus holder, by its holder key.
  readonly holder?: HolderKey | undefined
  // With a one-word holder key: the stock whose ultimate beneficial owner of
  // the key is the focus, not the holder of it.
  //
  // Decision: a one-word ultimate beneficial owner is matched within its stock
  // (apps/dashboard/docs/adr/0161-a-one-word-ultimate-beneficial-owner-is-matched-within-its-stock.md)
  readonly of?: StockCode | undefined
  // The focus custodian, by its broker code or its name's key.
  readonly custodian?: CustodianId | undefined
  // Always undefined: the router lays the parsed search over the raw one, so
  // only a day set undefined drops a URL's, and the route sends it on
  // without one (tests/routes/investor-harbor.test.tsx).
  readonly day?: WibDate | undefined
  // The Off list filter: `hide` hides the Off list's nodes and rows;
  // absent shows them.
  readonly offList?: HideParam | undefined
  // The ultimate beneficial owners' filter, likewise: `hide` hides their nodes
  // and marks on the map. The side panel lists them all the same.
  readonly owners?: HideParam | undefined
}

const HideParam = Schema.Literal("hide")
type HideParam = typeof HideParam.Type

const stockField = (raw: unknown) =>
  field(StockCode, typeof raw === "string" ? raw.toUpperCase() : raw)

/**
 * Keeps the fields that parse and drops anything else, an `of` with no
 * one-word holder and a day too; a stock code and a custodian as typed in any case. A URL naming two foci names none,
 * and the route opens the default stock's map (`defaultFocus`). A
 * dropped one is set `undefined`: the router lays the validated search
 * over the raw one, which would keep it.
 */
export const parseInvestorHarborSearch = Effect.fnUntraced(function* (
  raw: Record<string, unknown>
): Effect.fn.Return<InvestorHarborSearch> {
  const stock = yield* stockField(raw.stock)
  const holder = yield* field(HolderKey, raw.holder)
  const custodian = yield* field(
    CustodianId,
    typeof raw.custodian === "string"
      ? raw.custodian.toUpperCase()
      : raw.custodian
  )
  const named = [stock, holder, custodian].filter(
    (focus) => focus !== undefined
  ).length
  const one = named === 1
  const within = one && holder !== undefined && (yield* isOneWord(holder))
  return {
    stock: one ? stock : undefined,
    holder: one ? holder : undefined,
    of: within ? yield* stockField(raw.of) : undefined,
    custodian: one ? custodian : undefined,
    day: undefined,
    offList: yield* field(HideParam, raw.offList),
    owners: yield* field(HideParam, raw.owners),
  }
})

// The stock the nav's link names (nav.ts) and a URL naming no focus opens on:
// the largest by market cap, fixed rather than ranked each day, as the owner
// chose (no market cap is read).
export const DEFAULT_STOCK = StockCode.make("BBCA")

// The search a URL naming no focus is sent on to: the default stock's, with
// its filters kept; undefined when it names one.
export const defaultFocus = (search: InvestorHarborSearch) =>
  Effect.sync(() =>
    search.stock === undefined &&
    search.holder === undefined &&
    search.custodian === undefined
      ? { ...search, stock: DEFAULT_STOCK }
      : undefined
  )

// A refocus's search over the one before: the new focus, the others
// cleared, the filters kept.
export const refocused = (previous: InvestorHarborSearch, focus: Refocus) =>
  Effect.succeed<InvestorHarborSearch>({
    stock: undefined,
    holder: undefined,
    of: undefined,
    custodian: undefined,
    ...focus,
    offList: previous.offList,
    owners: previous.owners,
  })

// The search of a holder focus the read took another way: a key the day lists
// only as repeats of another key's blocks is that key's, and a stock's
// one-word owner that is one of its holders is that holder (`investorHarborRead`),
// so the URL names the holder the map draws.
export const resolvedHolder = (
  asked: InvestorHarborQuery,
  read: { readonly focus: InvestorHarborRead["focus"] }
) =>
  Effect.sync(() =>
    asked.focus?.kind === "holder" &&
    read.focus?.kind === "holder" &&
    (read.focus.key !== asked.focus.key || read.focus.of !== asked.focus.of)
      ? { holder: read.focus.key, of: read.focus.of }
      : undefined
  )

export const queryOf = ({
  stock,
  holder,
  of,
  custodian,
}: InvestorHarborSearch) =>
  Effect.succeed<InvestorHarborQuery>({
    focus:
      stock !== undefined
        ? { kind: "stock", code: stock }
        : holder !== undefined
          ? { kind: "holder", key: holder, of }
          : custodian !== undefined
            ? { kind: "custodian", id: custodian }
            : undefined,
  })
