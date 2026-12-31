// Investor Harbor's view model (spec apinrdw/kumora#733, "View model"): the
// read turned into what the page shows, the focus's side panel, a section
// per band, its custodians and a custodian focus's book, and the graph
// (lib/investor-harbor-graph.ts).
import type { BrokerCode, StockCode, WibDate } from "@workspace/relay"
import { Effect } from "effect"

import type { CustodianId, HolderKey } from "@/domain/holdings"
import {
  type ListedPrice,
  listedPrices,
  uncountedSplits,
} from "@/domain/share-splits"
import type {
  InvestorHarborCustodianLink,
  InvestorHarborLink,
  InvestorHarborOffList,
  InvestorHarborRead,
} from "@/server/holdings/investor-harbor-schema"

import { type FilterChip, chipsOf } from "./investor-harbor-filters"
import {
  type Band,
  type GraphFocus,
  graphOf,
  type MapCustodian,
  type MapGraph,
  type ShownMove,
  shownChangeOf,
  shownMoveOf,
  type Stocks,
  valueOf,
} from "./investor-harbor-graph"
import { nodeId } from "./investor-harbor-ids"
import { ownerNotes } from "./investor-harbor-owner-notes"
import { type OwnerSection, ownerSection } from "./investor-harbor-owners"
import { reportedOf, type ReportedStock } from "./investor-harbor-reported"

// A holding as the side panel lists it: a stock focus's holder, or a
// holder focus's stock.
export interface MapHolder extends InvestorHarborLink {
  readonly shownMove: ShownMove
  // The move its figures show beside its chip (`shownChangeOf`): never the
  // stored `move` of a crossing.
  readonly shownChange: InvestorHarborLink["move"]
  // Its stock's, as the report prints it.
  readonly issuerName: string | undefined
}

// One of a band's.
export interface BandHolder extends MapHolder {
  // How many stocks a stock focus's holder is in, the focus with them;
  // undefined for a holder focus's stock.
  readonly stocks: number | undefined
  // In rupiah; undefined when its stock has no close, or its split is held
  // (`valueOf`).
  readonly value: number | undefined
  // Its shown change's shares at the same close, signed; undefined with no
  // share change or no value.
  readonly moveValue: number | undefined
}

// A row of the side panel's holder moves: a band's holding that moved, or
// one that left its band's list in the band's own period.
export type HolderMove =
  | {
      readonly kind: "holding"
      readonly node: string
      readonly holding: BandHolder
    }
  | {
      readonly kind: "off list"
      readonly node: string
      readonly left: InvestorHarborOffList
    }

// One band's section of the side panel.
export interface BandSection {
  readonly band: Band
  // The band's report: the 5% band's trading day, the 1% band's above-1%
  // report; undefined when none is parsed.
  readonly date: WibDate | undefined
  // Most % first, then by name and stock.
  readonly holders: ReadonlyArray<BandHolder>
  // Their summed % × 100.
  readonly totalHundredths: number
  // The values there are, summed, and how many holdings have none;
  // undefined when none has one.
  readonly value: { readonly sum: number; readonly without: number } | undefined
}

// A custodian focus's book: what it holds, for whom.
export interface CustodianBook {
  // The most value first, those with none last; then most shares, then by
  // name.
  readonly holders: ReadonlyArray<{
    readonly key: HolderKey
    readonly name: string
    // Held through it, in every stock.
    readonly shares: number
    // Those shares at their stocks' closes, summed; undefined when none has
    // a value.
    readonly value: number | undefined
    // By code.
    readonly stocks: ReadonlyArray<StockCode>
  }>
  // Most shares first, then by code.
  readonly stocks: ReadonlyArray<{
    readonly code: StockCode
    readonly issuerName: string | undefined
    // Held through it, by every holder.
    readonly shares: number
    readonly holders: number
  }>
}

// What the map is drawn around.
export type FocusView = (
  | {
      readonly kind: "stock"
      readonly code: StockCode
      readonly issuerName: string | undefined
    }
  | {
      readonly kind: "holder"
      readonly key: HolderKey
      readonly name: string | undefined
      // The one stock it is within, as that stock's ultimate beneficial
      // owner, if any.
      readonly of: StockCode | undefined
    }
  | {
      readonly kind: "custodian"
      readonly id: CustodianId
      readonly broker: BrokerCode | undefined
      readonly name: string | undefined
      readonly book: CustodianBook
    }
) & {
  // What the map is of: a stock's code, a holder's or custodian's name,
  // else its key or id.
  readonly title: string
  // The 5% band, then the 1% band; the 5% band only for a day before any
  // above-1% month, none for a custodian focus.
  readonly bands: ReadonlyArray<BandSection>
  // The hop beyond, so the side panel lists every node the graph draws: a
  // stock focus's holders' other stocks, by the bands' order of their
  // holders, or a holder focus's stocks' other holders, by its stocks';
  // each most % first, valued as a band's are. None for a custodian focus,
  // whose book lists its holders and stocks.
  readonly beyond: ReadonlyArray<BandHolder>
  // The custodians the graph draws, but the focus; most shares first.
  readonly custodians: ReadonlyArray<MapCustodian>
  // A stock focus's register report; undefined when none was published by
  // the day.
  readonly owners: OwnerSection | undefined
  // The other stocks that report a stock focus's owners, or those that report
  // a holder focus, by code.
  readonly reported: ReadonlyArray<ReportedStock>
  // Whether some were left out: the read takes only so many rows.
  readonly reportedCut: boolean
  // What a stock focus's ultimate beneficial owners are missing, and why;
  // none for another focus or with no day parsed.
  readonly ownerNotes: ReadonlyArray<string>
  readonly graph: MapGraph
  // The chip bar's, in its order, only those with nodes to hide.
  readonly chips: ReadonlyArray<FilterChip>
  // Its earlier holdings, latest to leave first, then by name and stock.
  readonly offList: ReadonlyArray<InvestorHarborOffList>
  // Whether older leavings were left out: the read keeps the newest.
  readonly offListCut: boolean
  // The band holdings that moved and those that left in their band's
  // period, the largest change in value first (`holderMovesOf`).
  readonly moves: ReadonlyArray<HolderMove>
  // Every above-5% holding's shares at each custodian, as read.
  readonly accounts: ReadonlyArray<InvestorHarborCustodianLink>
  // Each stock's issuer and closes: a selected node's holding is valued at
  // them (lib/investor-harbor-details.ts).
  readonly stocks: Stocks
}

export interface InvestorHarborView {
  readonly day: WibDate | undefined
  readonly month: WibDate | undefined
  readonly focus: FocusView | undefined
}

// A holding with what the side panel shows of it.
const shownOf = Effect.fnUntraced(function* (
  link: InvestorHarborLink,
  issuers: ReadonlyMap<StockCode, string>
) {
  return {
    ...link,
    shownMove: yield* shownMoveOf(link),
    shownChange: yield* shownChangeOf(link),
    issuerName: issuers.get(link.code),
  } satisfies MapHolder as MapHolder
})

// A band's values, summed.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const totalOf = (holders: ReadonlyArray<Pick<BandHolder, "value">>) =>
  Effect.sync((): BandSection["value"] => {
    const values = holders.flatMap(({ value }) => value ?? [])
    return values.length === 0
      ? undefined
      : {
          sum: values.reduce((sum, value) => sum + value, 0),
          without: holders.length - values.length,
        }
  })

// A holding with its value and its move's at the as-of day's close.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
export const valuedOf = Effect.fnUntraced(function* (
  link: InvestorHarborLink,
  { issuers, prices }: Stocks,
  stocks: number | undefined
) {
  const shown = yield* shownOf(link, issuers)
  const shareChange = shown.shownChange?.shareChange
  return {
    ...shown,
    stocks,
    value: yield* valueOf(link, prices),
    moveValue:
      shareChange === undefined
        ? undefined
        : yield* valueOf({ ...link, shares: shareChange }, prices),
  } satisfies BandHolder as BandHolder
})

const section = Effect.fnUntraced(function* (
  band: Band,
  date: WibDate | undefined,
  links: ReadonlyArray<InvestorHarborLink>,
  stocks: Stocks,
  held: ReadonlyMap<HolderKey, ReadonlySet<StockCode>> | undefined
) {
  const holders: Array<BandHolder> = []
  for (const link of links)
    if (link.band === band)
      holders.push(yield* valuedOf(link, stocks, held?.get(link.holder)?.size))
  holders.sort(
    (a, b) =>
      b.percentageHundredths - a.percentageHundredths ||
      a.name.localeCompare(b.name) ||
      a.code.localeCompare(b.code)
  )
  return {
    band,
    date,
    holders,
    totalHundredths: holders.reduce(
      (sum, { percentageHundredths }) => sum + percentageHundredths,
      0
    ),
    value: yield* totalOf(holders),
  } satisfies BandSection as BandSection
})

// The holding of the most % in either band, the first in the bands' order on
// a tie; undefined with none.
export const largestOf = (bands: ReadonlyArray<BandSection>) =>
  Effect.sync(() =>
    bands
      .flatMap(({ holders }) => holders)
      .reduce<BandHolder | undefined>(
        (most, holder) =>
          most === undefined ||
          holder.percentageHundredths > most.percentageHundredths
            ? holder
            : most,
        undefined
      )
  )

// All of a stock's listed shares, % × 100.
export const ALL_SHARES = 10_000

// What a stock's bands say of its listed shares: the stakes they list, and
// whom those cover, every ≥1% holder with an above-1% month read, else only
// the above-5%. Then either what they leave, which no holder they cover holds
// (Under 1%, or not broken down below 5%), or, when their stakes sum past
// 100% as a day's and a month's reports overlap, that, with nothing left.
export type Coverage = {
  readonly from: Band
  readonly heldHundredths: number
} & (
  | { readonly kind: "left"; readonly leftHundredths: number }
  | { readonly kind: "over" }
)

// What the bands leave is named by whom they cover: what no ≥1% holder holds
// is Under 1%, but what no above-5% holder holds may hold ≥1% holders.
export const LEFT_NAME = {
  "1%": "Under 1%",
  "5%": "Not broken down below 5%",
} as const satisfies Record<Band, string>

export const coverageOf = (bands: ReadonlyArray<BandSection>) =>
  Effect.sync((): Coverage => {
    const from = bands.some(({ band }) => band === "1%") ? "1%" : "5%"
    const heldHundredths = bands.reduce(
      (sum, { totalHundredths }) => sum + totalHundredths,
      0
    )
    return heldHundredths > ALL_SHARES
      ? { kind: "over", from, heldHundredths }
      : {
          kind: "left",
          from,
          heldHundredths,
          leftHundredths: ALL_SHARES - heldHundredths,
        }
  })

// The stocks of each holder of `holdings`.
const stocksBy = (holdings: ReadonlyArray<InvestorHarborLink>) =>
  Effect.sync(() => {
    const stocks = new Map<HolderKey, Set<StockCode>>()
    for (const { holder, code } of holdings)
      stocks.set(holder, (stocks.get(holder) ?? new Set()).add(code))
    return stocks
  })

// The hop beyond in the side panel's order: grouped by the first-hop row
// it hangs off, a holder of a stock focus or a stock of a holder focus.
const beyondOf = Effect.fnUntraced(function* (
  kind: "stock" | "holder",
  bands: ReadonlyArray<BandSection>,
  hops: ReadonlyArray<InvestorHarborLink>,
  stocks: Stocks
) {
  const near = (link: InvestorHarborLink): string =>
    kind === "stock" ? link.holder : link.code
  const row = new Map<string, number>()
  for (const { holders } of bands)
    for (const holder of holders)
      if (!row.has(near(holder))) row.set(near(holder), row.size)
  const beyond: Array<BandHolder> = []
  for (const hop of hops) beyond.push(yield* valuedOf(hop, stocks, undefined))
  return beyond.sort(
    (a, b) =>
      (row.get(near(a)) ?? row.size) - (row.get(near(b)) ?? row.size) ||
      b.percentageHundredths - a.percentageHundredths ||
      a.name.localeCompare(b.name) ||
      a.code.localeCompare(b.code)
  )
})

// The custodians of `links`, each once, by id.
const custodiansOf = (links: ReadonlyArray<InvestorHarborCustodianLink>) =>
  Effect.sync((): ReadonlyArray<MapCustodian> => {
    const byId = new Map<
      CustodianId,
      { custodian: MapCustodian; holders: Set<HolderKey> }
    >()
    for (const link of links) {
      const known = byId.get(link.custodian)
      const holders = known?.holders ?? new Set<HolderKey>()
      holders.add(link.holder)
      byId.set(link.custodian, {
        custodian: {
          id: link.custodian,
          broker: link.broker,
          name: link.name,
          shares: (known?.custodian.shares ?? 0) + link.shares,
          holders: holders.size,
        },
        holders,
      })
    }
    return [...byId.values()]
      .map(({ custodian }) => custodian)
      .sort((a, b) => b.shares - a.shares || a.name.localeCompare(b.name))
  })

// A custodian focus's book, from its own links.
// Decision: a stake is valued at the as-of day's close, and no other
// (apps/dashboard/docs/adr/0149-a-stake-is-valued-at-the-as-of-days-close-and-no-other.md)
const bookOf = Effect.fnUntraced(function* (
  id: CustodianId,
  custodians: ReadonlyArray<InvestorHarborCustodianLink>,
  holdings: ReadonlyArray<InvestorHarborLink>,
  { issuers, prices }: Stocks
) {
  const names = new Map(
    holdings.map((holding) => [holding.holder, holding.name])
  )
  const holders = new Map<
    HolderKey,
    { shares: number; value: number | undefined; stocks: Set<StockCode> }
  >()
  const stocks = new Map<
    StockCode,
    { shares: number; holders: Set<HolderKey> }
  >()
  for (const link of custodians) {
    if (link.custodian !== id) continue
    const holder = holders.get(link.holder) ?? {
      shares: 0,
      value: undefined,
      stocks: new Set<StockCode>(),
    }
    // Only the above-5% report lists accounts.
    const value = yield* valueOf({ ...link, band: "5%" }, prices)
    holder.shares += link.shares
    if (value !== undefined) holder.value = (holder.value ?? 0) + value
    holder.stocks.add(link.code)
    holders.set(link.holder, holder)
    const stock = stocks.get(link.code) ?? {
      shares: 0,
      holders: new Set<HolderKey>(),
    }
    stock.shares += link.shares
    stock.holders.add(link.holder)
    stocks.set(link.code, stock)
  }
  return {
    holders: [...holders]
      .map(([key, { shares, value, stocks: of }]) => ({
        key,
        name: names.get(key) ?? key,
        shares,
        value,
        stocks: [...of].sort(),
      }))
      .sort(
        (a, b) =>
          (b.value ?? -1) - (a.value ?? -1) ||
          b.shares - a.shares ||
          a.name.localeCompare(b.name)
      ),
    stocks: [...stocks]
      .map(([code, { shares, holders: of }]) => ({
        code,
        issuerName: issuers.get(code),
        shares,
        holders: of.size,
      }))
      .sort((a, b) => b.shares - a.shares || a.code.localeCompare(b.code)),
  } satisfies CustodianBook as CustodianBook
})

// What changed of a stock's or holder's bands: each holding with a holder
// move or a crossing of 5%, and each the focus left in its band's own period,
// its trading day or its month, so not one that left before. The largest
// change in value first, those with none after it by name.
const holderMovesOf = Effect.fnUntraced(function* (
  kind: "stock" | "holder",
  bands: ReadonlyArray<BandSection>,
  offList: ReadonlyArray<InvestorHarborOffList>
) {
  const end = kind === "stock" ? "holder" : "stock"
  const keyOf = ({ holder, code }: { holder: HolderKey; code: StockCode }) =>
    nodeId(end, end === "holder" ? holder : code)
  const moves: Array<HolderMove> = []
  for (const { holders } of bands)
    for (const holding of holders)
      if (holding.shownMove !== "unchanged")
        moves.push({ kind: "holding", node: yield* keyOf(holding), holding })
  const periods = new Map(bands.map(({ band, date }) => [band, date]))
  for (const left of offList)
    if (periods.get(left.band) === left.since)
      moves.push({ kind: "off list", node: yield* keyOf(left), left })
  const size = (move: HolderMove) =>
    move.kind === "holding" && move.holding.moveValue !== undefined
      ? Math.abs(move.holding.moveValue)
      : -1
  const name = (move: HolderMove) =>
    move.kind === "holding" ? move.holding.name : move.left.name
  return moves.sort(
    (a, b) => size(b) - size(a) || name(a).localeCompare(name(b))
  )
})

// The focus as the page names it.
const focusOf = Effect.fnUntraced(function* (
  read: InvestorHarborRead,
  focus: NonNullable<InvestorHarborRead["focus"]>,
  stocks: Stocks
) {
  if (focus.kind === "stock")
    return {
      kind: "stock" as const,
      code: focus.code,
      issuerName: focus.issuerName,
      title: focus.code as string,
    }
  if (focus.kind === "holder")
    return {
      kind: "holder" as const,
      key: focus.key,
      name: focus.name,
      of: focus.of,
      title: focus.name ?? focus.key,
    }
  return {
    kind: "custodian" as const,
    id: focus.id,
    broker: focus.broker,
    name: focus.name,
    title: focus.name ?? focus.id,
    book: yield* bookOf(focus.id, read.custodians, read.links, stocks),
  }
})

// The focus as the graph draws it.
const graphFocusOf = (named: Effect.Success<ReturnType<typeof focusOf>>) =>
  Effect.succeed<GraphFocus>(
    named.kind === "stock"
      ? named
      : named.kind === "holder"
        ? named
        : {
            kind: "custodian",
            id: named.id,
            broker: named.broker,
            title: named.title,
            holders: named.book.holders,
          }
  )

// What `read` says of the stocks in view. Each band's shares are its own
// list's: the day's, or the month's.
const stocksInView = Effect.fnUntraced(function* ({
  day,
  month,
  issuers,
  closes: read,
  splits,
}: InvestorHarborRead): Effect.fn.Return<Stocks> {
  const closes =
    read === "not read"
      ? read
      : new Map(read.map(({ code, close }) => [code, close]))
  const listedOn = Effect.fnUntraced(function* (list: WibDate | undefined) {
    if (day === undefined || list === undefined || closes === "not read")
      return {
        prices: new Map<StockCode, ListedPrice>(),
        uncounted: new Map<StockCode, WibDate>(),
      }
    const prices = yield* listedPrices(closes, day, list, splits)
    return {
      prices,
      uncounted: yield* uncountedSplits(prices, day, list, splits),
    }
  })
  const daily = yield* listedOn(day)
  const monthly = yield* listedOn(month)
  return {
    issuers: new Map(issuers.map(({ code, issuerName }) => [code, issuerName])),
    closes,
    prices: { "5%": daily.prices, "1%": monthly.prices },
    uncounted: { "5%": daily.uncounted, "1%": monthly.uncounted },
  }
})

export const investorHarborView = Effect.fnUntraced(function* (
  read: InvestorHarborRead
): Effect.fn.Return<InvestorHarborView> {
  const { day, month, focus, links, offList } = read
  if (focus === undefined) return { day, month, focus: undefined }
  const stocks = yield* stocksInView(read)
  const bands: Array<BandSection> = []
  if (focus.kind !== "custodian") {
    const held =
      focus.kind === "stock"
        ? yield* stocksBy([...links, ...read.hops])
        : undefined
    if (day !== undefined)
      bands.push(yield* section("5%", day, links, stocks, held))
    if (month !== undefined)
      bands.push(yield* section("1%", month, links, stocks, held))
  }
  const earlier = [...offList].sort(
    (a, b) =>
      b.since.localeCompare(a.since) ||
      a.name.localeCompare(b.name) ||
      a.code.localeCompare(b.code)
  )
  const named = yield* focusOf(read, focus, stocks)
  const custodians = (yield* custodiansOf(read.custodians)).filter(
    ({ id }) => focus.kind !== "custodian" || id !== focus.id
  )
  const owners = yield* ownerSection(read, links)
  const reported = yield* reportedOf(read, stocks.issuers)
  const asOf = day ?? month
  const graph = yield* graphOf({
    focus: yield* graphFocusOf(named),
    asOf,
    holdings:
      focus.kind === "custodian"
        ? links
        : bands.flatMap(({ holders }) => holders),
    offList: earlier,
    hops: read.hops,
    owners: owners?.owners ?? [],
    reported,
    custodians,
    custodianLinks: read.custodians,
    ...stocks,
  })
  return {
    day,
    month,
    focus: {
      ...named,
      bands,
      beyond:
        focus.kind === "custodian"
          ? []
          : yield* beyondOf(focus.kind, bands, read.hops, stocks),
      custodians,
      owners,
      reported,
      reportedCut: read.reportedCut,
      ownerNotes:
        focus.kind === "stock" && asOf !== undefined
          ? yield* ownerNotes(focus.code, asOf, owners, read.unreadReport)
          : [],
      graph,
      chips: yield* chipsOf(graph),
      offList: earlier,
      offListCut: read.offListCut,
      moves:
        focus.kind === "custodian"
          ? []
          : yield* holderMovesOf(focus.kind, bands, earlier),
      accounts: read.custodians,
      stocks,
    },
  }
})
