// Investor Harbor's map search: its matches, and what picking one does. Kept
// from the URL parser (investor-harbor-search.ts), which every page loads.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"

import { drawnGraph, type Filter } from "./investor-harbor-filters"
import type { MapGraph, MapNode, Refocus } from "./investor-harbor-graph"
import { nodeId } from "./investor-harbor-ids"
import { ownerFocus } from "./investor-harbor-owners"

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
 * the chip bar's filters hide isn't shown; one drawn on demand is, round its hub.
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
