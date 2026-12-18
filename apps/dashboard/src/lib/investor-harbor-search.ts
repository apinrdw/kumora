// What /investor-harbor reads from its URL (spec apinrdw/kumora#733, "Route"):
// the focus and the as-of trading day, each left out when absent, so a plain
// link opens the default stock's map on the newest day.
import { StockCode, WibDate } from "@workspace/relay"
import { Effect, Schema } from "effect"

import {
  CustodianId,
  HolderKey,
  type InvestorHarborQuery,
  isOneWord,
  type MoveKind,
} from "@/domain/holdings"

import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"

import { drawnGraph, type Filter } from "./investor-harbor-filters"
import type { MapGraph, MapNode, Refocus } from "./investor-harbor-graph"
import { nodeId } from "./investor-harbor-ids"
import { ownerFocus } from "./investor-harbor-owners"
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
  // The as-of trading day; absent for the newest parsed.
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
 * one-word holder too; a stock code and a custodian as typed in any case. A URL naming two foci names none,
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
    day: yield* field(WibDate, raw.day),
    offList: yield* field(HideParam, raw.offList),
    owners: yield* field(HideParam, raw.owners),
  }
})

// The stock a URL naming no focus opens on: the largest by market cap, fixed
// rather than ranked each day, as the owner chose (no market cap is read).
const DEFAULT_STOCK = StockCode.make("BBCA")

// The search a URL naming no focus is sent on to: the default stock's, with
// its day and filters kept; undefined when it names one.
export const defaultFocus = (search: InvestorHarborSearch) =>
  Effect.sync(() =>
    search.stock === undefined &&
    search.holder === undefined &&
    search.custodian === undefined
      ? { ...search, stock: DEFAULT_STOCK }
      : undefined
  )

// A refocus's search over the one before: the new focus, the others
// cleared, the day and the filters kept.
export const refocused = (previous: InvestorHarborSearch, focus: Refocus) =>
  Effect.succeed<InvestorHarborSearch>({
    stock: undefined,
    holder: undefined,
    of: undefined,
    custodian: undefined,
    ...focus,
    day: previous.day,
    offList: previous.offList,
    owners: previous.owners,
  })

/**
 * Where an Investor Tides row opens the map (spec apinrdw/kumora#733, "Links
 * in"): its stock, as of the row's day for a Daily row; a Monthly row's month
 * isn't a trading day, so it opens the newest.
 */
export const investorHarborMoveSearch = (
  kind: MoveKind,
  stock: StockCode,
  period: WibDate
) =>
  Effect.succeed<InvestorHarborSearch>(
    kind === "daily" ? { stock, day: period } : { stock }
  )

// What the map's search offers (server/holdings/investor-harbor-search-list.ts,
// `investorHarborSearchList`).
export interface FocusList {
  readonly stocks: ReadonlyArray<{
    readonly code: StockCode
    readonly issuerName: string
  }>
  readonly holders: ReadonlyArray<{
    readonly key: HolderKey
    readonly name: string
    // As a register report names it an ultimate beneficial owner, when one does.
    readonly reportedAs?: string | undefined
  }>
  // The ultimate beneficial owners that are none of `holders`.
  readonly owners: ReadonlyArray<{
    readonly key: HolderKey
    // As a report prints it.
    readonly name: string
    // A one-word key's one stock, where it is none of the holders.
    readonly of?: StockCode | undefined
  }>
}

// One match of the search.
export type FocusMatch =
  | {
      readonly kind: "stock"
      readonly code: StockCode
      readonly name: string
    }
  | {
      readonly kind: "holder"
      readonly key: HolderKey
      readonly name: string
      // As the list's.
      readonly reportedAs?: string | undefined
    }
  | {
      readonly kind: "owner"
      readonly key: HolderKey
      readonly name: string
      readonly of: StockCode | undefined
    }

/**
 * The search's first `shown` matches of `query`: stocks whose code starts
 * with it, then stocks whose code or issuer name holds every word typed,
 * then holders whose name does, as published or as reported, then ultimate
 * beneficial owners whose name does. An empty query lists the stocks.
 */
export const findFoci = (list: FocusList, query: string, shown: number) =>
  Effect.sync((): ReadonlyArray<FocusMatch> => {
    const typed = query.toUpperCase().split(/\s+/).filter(Boolean)
    const holds = (text: string) => {
      const upper = text.toUpperCase()
      return typed.every((word) => upper.includes(word))
    }
    const stock = ({ code, issuerName }: FocusList["stocks"][number]) => ({
      kind: "stock" as const,
      code,
      name: issuerName,
    })
    if (typed.length === 0) return list.stocks.slice(0, shown).map(stock)
    const [first = ""] = typed
    const byCode = list.stocks.filter(
      ({ code }) => typed.length === 1 && code.startsWith(first)
    )
    const byName = list.stocks.filter(
      (each) =>
        !byCode.includes(each) && holds(`${each.code} ${each.issuerName}`)
    )
    const holders = list.holders.filter(
      ({ name, reportedAs = "" }) => holds(name) || holds(reportedAs)
    )
    const owners = list.owners.filter(({ name }) => holds(name))
    return [
      ...[...byCode, ...byName].map(stock),
      ...holders.map(({ key, name, reportedAs }) => ({
        kind: "holder" as const,
        key,
        name,
        reportedAs,
      })),
      ...owners.map(({ key, name, of }) => ({
        kind: "owner" as const,
        key,
        name,
        of,
      })),
    ].slice(0, shown)
  })

// A match's node id, and the refocus onto it.
const matchNode = Effect.fnUntraced(function* (match: FocusMatch) {
  if (match.kind === "stock")
    return {
      id: yield* nodeId("stock", match.code),
      refocus: { stock: match.code } satisfies Refocus as Refocus,
    }
  return {
    id: yield* nodeId("holder", match.key),
    refocus: yield* ownerFocus({
      key: match.key,
      of: match.kind === "owner" ? match.of : undefined,
    }),
  }
})

// Whether a node of a match's id is the match: a one-word key's node is a
// stock's owner, or a holder, as its refocus says.
const isMatch = ({ refocus }: MapNode, match: FocusMatch) =>
  Effect.sync(() => {
    const of = match.kind === "owner" ? match.of : undefined
    return of === (refocus && "of" in refocus ? refocus.of : undefined)
  })

/**
 * What picking a search match does (spec apinrdw/kumora#790, "Drawing"):
 * a match the map draws, but its focus, is highlighted in place, labelled
 * though the map draws too many nodes to label each; any other refocuses
 * the map on it, so the search still reaches what is out of view. A node
 * the legend's filters hide isn't shown; one drawn on demand is, round its hub.
 */
export const pickOf = Effect.fnUntraced(function* (
  graph: Pick<MapGraph, "nodes" | "links"> | undefined,
  match: FocusMatch,
  hidden: ReadonlySet<Filter>
): Effect.fn.Return<
  { readonly highlight: string } | { readonly refocus: Refocus }
> {
  const { id, refocus } = yield* matchNode(match)
  const shown =
    graph === undefined ? [] : (yield* drawnGraph(graph, hidden)).nodes
  const node = shown.find((each) => each.id === id && !each.focus)
  return node !== undefined && (yield* isMatch(node, match))
    ? { highlight: id }
    : { refocus }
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
  day,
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
    day,
  })
