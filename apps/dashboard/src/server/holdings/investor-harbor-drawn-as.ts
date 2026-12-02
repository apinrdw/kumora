// The holder a register report's row is drawn as in its stock: one rule for a
// stock focus's owners, the stocks that report a focus, and the search.
import type { StockCode } from "@workspace/relay"
import { Effect } from "effect"

import type { HolderKey } from "@/domain/holdings"

// A repeat block's key in a stock, and the holding it folded into.
export interface Folded {
  readonly code: StockCode
  readonly alias: HolderKey
  readonly key: HolderKey
  readonly hundredths: number
}

const largestFirst = (folded: ReadonlyArray<Folded>) =>
  Effect.sync(() => [...folded].sort((a, b) => b.hundredths - a.hundredths))

// Of repeat blocks' keys, the key of the largest holding each folded into, in
// any stock.
export const largestFolded = Effect.fnUntraced(function* (
  folded: ReadonlyArray<Folded>
) {
  const keys = new Map<HolderKey, HolderKey>()
  for (const { alias, key } of yield* largestFirst(folded))
    if (!keys.has(alias)) keys.set(alias, key)
  return keys
})

// The holder of a stock a name's key is there: itself where it holds the
// stock, else the largest holding its repeat blocks fold into. Undefined when
// it is none of the stock's holders.
export type HolderIn = (
  code: StockCode,
  key: string
) => Effect.Effect<HolderKey | undefined>

// `links` are the holdings of the stocks asked for, and `folded` their repeat
// blocks.
//
// Decision: Investor Harbor matches holders across stocks and reports by
// holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
export const holderInOf = Effect.fnUntraced(function* (
  links: Iterable<{ readonly code: StockCode; readonly holder: HolderKey }>,
  folded: ReadonlyArray<Folded>
): Effect.fn.Return<HolderIn> {
  const stocks = new Map<StockCode, Map<string, HolderKey>>()
  const add = (code: StockCode, key: HolderKey, holder: HolderKey) => {
    const holders = stocks.get(code) ?? new Map<string, HolderKey>()
    stocks.set(code, holders)
    if (!holders.has(key)) holders.set(key, holder)
  }
  for (const { code, holder } of links) add(code, holder, holder)
  for (const { code, alias, key } of yield* largestFirst(folded))
    add(code, alias, key)
  return (code, key) => Effect.sync(() => stocks.get(code)?.get(key))
})
