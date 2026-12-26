// What /stocks/$CODE reads from its URL (spec apinrdw/kumora#363, "URL search
// params"): the Holdings tab's Holdings month and origin, which every monthly
// panel shows, the Holding composition chart's view, the Holder size panel's
// denominator and view (spec apinrdw/kumora#402), the Daily holders panel's
// day (apinrdw/kumora#677), and the open tab and the
// Broker inventory tab's range, measure, investor filter, chips, Scale,
// drag selection and its Broker summary's sort and segment (spec apinrdw/kumora#437, "Dashboard: the stock page"),
// and the Insider tab's page and filters (spec apinrdw/kumora#1150). Each is
// left out at its default, so a plain link stays short.
import { BrokerCode, WibDate } from "@workspace/relay"
import { Effect, Option, Schema, Struct } from "effect"

import { Month, SplitOrigin } from "@/domain/holdings"
import {
  InsiderFilter,
  NO_INSIDER_FILTER,
  PlaceKey,
} from "@/domain/ownership-changes"
import { stringifySearch } from "@/lib/search-url"
import {
  BrokerPair,
  type BuiltSpan,
  type Chip,
  ChipGroup,
  customFrom,
  customWindow,
  DEFAULT_CHIPS,
  DEFAULT_LENS,
  DEFAULT_RANGE,
  DEFAULT_SCALE,
  type InventoryWindow,
  FIRST_DIR,
  isGroup,
  type Lens,
  RANGE_PRESETS,
  type Scale,
  type Segment,
  shiftDay,
  SortDir,
  SummaryColumn,
  type SummarySort,
} from "@/lib/broker-inventory"

// The origin the panel or the chart shows: one, or combined (GLOSSARY.md
// "Origin"), which the origin switch labels All.
export type OriginShown = SplitOrigin | "all"

// The chart's view; absent for bars.
const ChartView = Schema.Literals(["table"])
export type ChartView = typeof ChartView.Type | "bars"

// What Holder size's shares are of; absent for shares outstanding. Scrip
// isn't split by origin, so local and foreign are always of their own
// scripless shares.
const SizeBase = Schema.Literals(["scripless"])
export type SizeBase = typeof SizeBase.Type | "outstanding"

// The open tab; absent for Broker inventory, the page's first. The Insider
// tab is named after its data, ownership changes.
// Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
// (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
const Tab = Schema.Literals(["holdings", "ownership-changes"])
export type Tab = typeof Tab.Type | "brokers"

// A range preset; absent for the default, 3M.
const RangeParam = Schema.Literals(
  RANGE_PRESETS.filter((preset) => preset !== DEFAULT_RANGE)
)

// Net value; absent for net lots.
const MeasureParam = Schema.Literals(["value"])

// Foreign or domestic sides only; absent for all.
const InvestorParam = Schema.Literals(["foreign", "domestic"])

// Shared; absent for Own range.
const ScaleParam = Schema.Literals(["shared"])

// The Broker summary's Buyers or Sellers; absent for All.
const SegmentParam = Schema.Literals(["buyers", "sellers"])

const decodeGroup = Schema.decodeUnknownOption(ChipGroup)
const decodeKey = Schema.decodeUnknownOption(PlaceKey)
const decodeFilter = Schema.decodeUnknownOption(InsiderFilter)
const FILTER_KEYS = Struct.keys(InsiderFilter.fields)
const decodeBroker = Schema.decodeUnknownOption(BrokerCode)
const decodePair = Schema.decodeUnknownOption(BrokerPair)

// With the Insider tab's filters (InsiderFilter), each absent when off. Only
// with the tab.
export interface StockSearch extends InsiderFilter {
  // The Holdings month; absent for the newest month any panel's report has.
  // Decision: the Holdings tab's monthly panels share one month and one origin
  // (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
  readonly month?: Month | undefined
  // The origin the monthly panels show; absent for all.
  readonly origin?: SplitOrigin | undefined
  readonly view?: typeof ChartView.Type | undefined
  // Holder size's denominator and view.
  readonly sizeBase?: typeof SizeBase.Type | undefined
  readonly sizeView?: typeof ChartView.Type | undefined
  // Each panel's own month and origin before they shared one: read into
  // `month` and `origin` on arrival, and always left out of the URL.
  readonly panel?: undefined
  readonly chart?: undefined
  readonly sizeMonth?: undefined
  readonly sizeOrigin?: undefined
  readonly holdersMonth?: undefined
  // Daily holders' trading day; absent for the stock's newest.
  readonly holdersDay?: WibDate | undefined
  readonly tab?: typeof Tab.Type | undefined
  readonly range?: typeof RangeParam.Type | undefined
  // A Custom range, both or neither, which replaces `range`.
  readonly from?: WibDate | undefined
  readonly to?: WibDate | undefined
  readonly measure?: typeof MeasureParam.Type | undefined
  readonly investor?: typeof InvestorParam.Type | undefined
  // The chips, in order: `buy` and `sell` are the groups, a broker code a
  // single broker's pairs, and a code and investor type, `AK.F`, one pair.
  // Empty for no chips; absent for both groups. The URL
  // holds them comma-separated (lib/search-url.ts).
  readonly brokers?: ReadonlyArray<Chip> | undefined
  readonly scale?: typeof ScaleParam.Type | undefined
  // The drag selection's first and last days, both or neither. The pinned
  // hover day is never in the URL.
  readonly selFrom?: WibDate | undefined
  readonly selTo?: WibDate | undefined
  // The Broker summary's sort column, absent for the default order, and its
  // direction, absent for the column's first.
  readonly sort?: SummaryColumn | undefined
  readonly sortDir?: SortDir | undefined
  readonly segment?: typeof SegmentParam.Type | undefined
  // The Insider tab's page: what is older, or newer, than the ownership change
  // or KSEI move keyed; neither for the newest. Only with the tab.
  readonly older?: PlaceKey | undefined
  readonly newer?: PlaceKey | undefined
}

const decodeDate = Schema.decodeUnknownOption(WibDate)

// A Custom range from both dates, From first, at most 2 years long.
const customRange = Effect.fnUntraced(function* (
  rawFrom: unknown,
  rawTo: unknown
) {
  const pair = yield* datePair(rawFrom, rawTo)
  if (pair === undefined) return { from: undefined, to: undefined }
  return { from: yield* customFrom(pair.from, pair.to), to: pair.to }
})

// Both dates, From first; else neither.
const datePair = (rawFrom: unknown, rawTo: unknown) =>
  Effect.sync(() => {
    const from = decodeDate(rawFrom)
    const to = decodeDate(rawTo)
    return Option.isNone(from) || Option.isNone(to) || from.value > to.value
      ? undefined
      : { from: from.value, to: to.value }
  })

// The `brokers` param that names `chips`.
export const chipsSearch = (chips: ReadonlyArray<Chip>) =>
  Effect.sync((): StockSearch => ({
    brokers: chips.join(",") === DEFAULT_CHIPS.join(",") ? undefined : chips,
  }))

// The chips a `brokers` list's entries name, in order, unknown entries and
// repeats dropped.
const chipsIn = (entries: ReadonlyArray<unknown>) =>
  Effect.sync(() => {
    const chips: Array<Chip> = []
    for (const entry of entries) {
      // Decision: a broker's foreign and domestic sides are never summed together
      // (apps/dashboard/docs/adr/0173-broker-inventory-keeps-each-investor-type-apart.md)
      const chip = decodeGroup(entry).pipe(
        Option.orElse((): Option.Option<Chip> => decodeBroker(entry)),
        Option.orElse(() => decodePair(entry))
      )
      if (Option.isSome(chip) && !chips.includes(chip.value))
        chips.push(chip.value)
    }
    return chips
  })

// A raw `brokers` as the chips it names: comma-separated as the URL holds
// it, or a list, as a navigation's search object holds it; dropped whole
// when none of a non-empty list parses.
const parseChips = Effect.fnUntraced(function* (raw: unknown) {
  const entries =
    typeof raw === "string" ? (raw === "" ? [] : raw.split(",")) : raw
  if (!Array.isArray(entries)) return undefined
  if (entries.length === 0) return []
  const chips = yield* chipsIn(entries)
  return chips.length === 0 ? undefined : (yield* chipsSearch(chips)).brokers
})

/**
 * Keeps the fields that parse and drops anything else, so a stale link still
 * opens the page. A dropped one is set `undefined`: the router lays the
 * validated search over the raw one, which would keep it.
 */
export const parseStockSearch = (
  raw: Record<string, unknown>
): Effect.Effect<StockSearch> =>
  Effect.gen(function* () {
    const custom = yield* customRange(raw.from, raw.to)
    const selection = yield* datePair(raw.selFrom, raw.selTo)
    const holdings = yield* holdingsParams(raw)
    // A Holdings panel's param opens Holdings: a link to a panel, or one from
    // before Broker inventory opened first.
    // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
    // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
    const tab = Object.values(holdings).some((param) => param !== undefined)
      ? "holdings"
      : Option.getOrUndefined(Schema.decodeUnknownOption(Tab)(raw.tab))
    return {
      // First, so it leads the URL.
      tab,
      ...holdings,
      ...(yield* insiderPage(tab === "ownership-changes" ? raw : {})),
      range:
        custom.to === undefined
          ? Option.getOrUndefined(
              Schema.decodeUnknownOption(RangeParam)(raw.range)
            )
          : undefined,
      ...custom,
      measure: Option.getOrUndefined(
        Schema.decodeUnknownOption(MeasureParam)(raw.measure)
      ),
      investor: Option.getOrUndefined(
        Schema.decodeUnknownOption(InvestorParam)(raw.investor)
      ),
      brokers: yield* parseChips(raw.brokers),
      scale: Option.getOrUndefined(
        Schema.decodeUnknownOption(ScaleParam)(raw.scale)
      ),
      selFrom: selection?.from,
      selTo: selection?.to,
      ...(yield* summarySortSearch(yield* parseSummarySort(raw))),
      segment: Option.getOrUndefined(
        Schema.decodeUnknownOption(SegmentParam)(raw.segment)
      ),
    }
  })

// The Insider tab's page key that parses, Older before Newer, and each of
// its filters that parses, the others `undefined`.
const insiderPage = (raw: Record<string, unknown>) =>
  Effect.sync(() => {
    const older = Option.getOrUndefined(decodeKey(raw.older))
    const filter = { ...NO_INSIDER_FILTER }
    for (const key of FILTER_KEYS)
      Object.assign(
        filter,
        Option.getOrUndefined(decodeFilter({ [key]: raw[key] }))
      )
    return {
      older,
      newer:
        older === undefined
          ? Option.getOrUndefined(decodeKey(raw.newer))
          : undefined,
      ...filter,
    } satisfies StockSearch
  })

// The Insider tab's filters `search` holds.
export const insiderFilterOf = (search: StockSearch) =>
  Effect.succeed<InsiderFilter>(Struct.pick(search, FILTER_KEYS))

// The search that sets or clears the Insider tab's filters in `change`: the
// newest page of the rows they keep.
export const insiderFilterSearch = (change: Partial<InsiderFilter>) =>
  Effect.succeed({
    ...change,
    older: undefined,
    newer: undefined,
  } satisfies StockSearch)

// A raw sort and direction as the sort they name: no column for the default
// order, a direction that doesn't parse at the column's first. A direction
// alone, from a link made before Net could be picked, is Net's.
const parseSummarySort = (raw: Record<string, unknown>) =>
  Effect.sync((): SummarySort | undefined => {
    const dir = Option.getOrUndefined(
      Schema.decodeUnknownOption(SortDir)(raw.sortDir)
    )
    const column = Option.getOrElse(
      Schema.decodeUnknownOption(SummaryColumn)(raw.sort),
      () => (dir === undefined ? undefined : ("net" as const))
    )
    return column === undefined
      ? undefined
      : { column, dir: dir ?? FIRST_DIR[column] }
  })

const decodeMonth = Schema.decodeUnknownOption(Month)
const decodeOrigin = Schema.decodeUnknownOption(SplitOrigin)

// The first of `raws` that parses as `decode` reads it.
const firstOf = <A>(
  decode: (raw: unknown) => Option.Option<A>,
  ...raws: ReadonlyArray<unknown>
) =>
  Effect.sync(() => Option.getOrUndefined(Option.firstSomeOf(raws.map(decode))))

// The params each panel had before they shared a month and an origin.
const LEGACY = [
  "panel",
  "chart",
  "sizeMonth",
  "sizeOrigin",
  "holdersMonth",
] as const

// The Holdings panels' params that parse, the others `undefined`. An old
// link's panel month or origin is the Holdings month or origin, `month` and
// `origin` first, then Major holders', Holder size's and the composition's.
// Decision: the Holdings tab's monthly panels share one month and one origin
// (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
const holdingsParams = Effect.fnUntraced(function* (
  raw: Record<string, unknown>
) {
  const month = yield* firstOf(
    decodeMonth,
    raw.month,
    raw.holdersMonth,
    raw.sizeMonth
  )
  const origin = yield* firstOf(
    decodeOrigin,
    raw.origin,
    raw.panel,
    raw.sizeOrigin,
    raw.chart
  )
  return {
    month,
    origin,
    view: Option.getOrUndefined(
      Schema.decodeUnknownOption(ChartView)(raw.view)
    ),
    sizeBase: Option.getOrUndefined(
      Schema.decodeUnknownOption(SizeBase)(raw.sizeBase)
    ),
    sizeView: Option.getOrUndefined(
      Schema.decodeUnknownOption(ChartView)(raw.sizeView)
    ),
    holdersDay: Option.getOrUndefined(
      Schema.decodeUnknownOption(WibDate)(raw.holdersDay)
    ),
    ...Object.fromEntries(LEGACY.map((key) => [key, undefined])),
  } satisfies StockSearch
})

// Whether a raw search holds a panel's own month or origin from before they
// shared one: its link is sent to the URL with the Holdings month and origin
// in their place.
export const legacyHoldings = (raw: Record<string, unknown>) =>
  Effect.sync(() => LEGACY.some((key) => raw[key] !== undefined))

// The `tab` param that opens `tab`. Another tab leaves the Holdings panels'
// params behind, since any of them opens Holdings, and each leaves the
// Insider tab's page and filters.
export const tabSearch = Effect.fnUntraced(function* (tab: Tab) {
  const page = yield* insiderPage({})
  if (tab === "holdings") return { tab, ...page } satisfies StockSearch
  return {
    tab: tab === "brokers" ? undefined : tab,
    ...(yield* holdingsParams({})),
    ...page,
  } satisfies StockSearch
})

// The stock page's URL on `tab`, such as a sign-in return path. `code` is
// raw, as the request named it.
export const stockHref = Effect.fnUntraced(function* (code: string, tab: Tab) {
  const search = stringifySearch(yield* tabSearch(tab))
  return `/stocks/${encodeURIComponent(code)}${search}`
})

// A raw search's tab the page doesn't have, such as `brokers`, which named
// Broker inventory before it opened first: its link is sent to the URL
// without it.
// Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
// (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
export const strayTab = (raw: Record<string, unknown>) =>
  Effect.sync(
    () =>
      raw.tab !== undefined &&
      Option.isNone(Schema.decodeUnknownOption(Tab)(raw.tab))
  )

// The range the Broker inventory tab reads.
export const inventoryWindow = (search: StockSearch) =>
  Effect.succeed<InventoryWindow>(
    search.from !== undefined && search.to !== undefined
      ? { from: search.from, to: search.to }
      : { range: search.range ?? DEFAULT_RANGE }
  )

// The search params that name `window`, the others cleared, and the
// selection with them: it was of the old range.
export const windowSearch = (window: InventoryWindow) =>
  Effect.succeed<StockSearch>({
    ...("range" in window
      ? {
          range: window.range === DEFAULT_RANGE ? undefined : window.range,
          from: undefined,
          to: undefined,
        }
      : { range: undefined, from: window.from, to: window.to }),
    selFrom: undefined,
    selTo: undefined,
  })

// The first and last of the days a broker's trades were matched on.
export interface BrokerDays {
  readonly first: WibDate
  readonly last: WibDate
}

// The search that opens Broker inventory with `broker` plotted alone, from a
// month before its first day to a month after its last, cut to the longest
// Custom range and to the built days: none where the range has none of them.
export const brokerInventorySearch = Effect.fnUntraced(function* (
  broker: BrokerCode,
  { first, last }: BrokerDays,
  { earliest, newest }: BuiltSpan
) {
  if (earliest === null) return undefined
  const { from, to } = yield* customWindow(
    yield* shiftDay(first, { months: -1 }),
    yield* shiftDay(last, { months: 1 }),
    newest
  )
  const start = from < earliest ? earliest : from
  if (start > to) return undefined
  return {
    ...(yield* windowSearch({ from: start, to })),
    ...(yield* chipsSearch([broker])),
  } satisfies StockSearch
})

// The drag selection as the first and last of `days`, the read's axis, it
// covers; none when it reaches outside them or covers no day.
export const selectionOf = (
  search: StockSearch,
  days: ReadonlyArray<WibDate>
) =>
  Effect.sync((): readonly [number, number] | undefined => {
    const { selFrom, selTo } = search
    const start = days[0]
    const end = days.at(-1)
    if (
      selFrom === undefined ||
      selTo === undefined ||
      start === undefined ||
      end === undefined ||
      selFrom < start ||
      selTo > end
    )
      return undefined
    const first = days.findIndex((day) => day >= selFrom)
    // The days are in order, so those up to `selTo` come first.
    const last = days.filter((day) => day <= selTo).length - 1
    return first === -1 || first > last ? undefined : [first, last]
  })

// What the Broker inventory tab's figures count.
export const lensOf = (search: StockSearch) =>
  Effect.succeed<Lens>({
    measure: search.measure ?? DEFAULT_LENS.measure,
    investor: search.investor ?? DEFAULT_LENS.investor,
  })

// The search params that name `lens`.
export const lensSearch = ({ measure, investor }: Lens) =>
  Effect.succeed<StockSearch>({
    measure: measure === DEFAULT_LENS.measure ? undefined : measure,
    investor: investor === DEFAULT_LENS.investor ? undefined : investor,
  })

// How the plotted lines share the chart's height.
export const scaleOf = (search: StockSearch) =>
  Effect.succeed<Scale>(search.scale ?? DEFAULT_SCALE)

// The search param that names `scale`.
export const scaleSearch = (scale: Scale) =>
  Effect.succeed<StockSearch>({
    scale: scale === DEFAULT_SCALE ? undefined : scale,
  })

// The Broker summary's sort, or none for the default order.
export const summarySortOf = (search: StockSearch) =>
  Effect.succeed<SummarySort | undefined>(
    search.sort === undefined
      ? undefined
      : { column: search.sort, dir: search.sortDir ?? FIRST_DIR[search.sort] }
  )

// The search params that name `sort`.
export const summarySortSearch = (sort: SummarySort | undefined) =>
  Effect.succeed<StockSearch>({
    sort: sort?.column,
    sortDir:
      sort === undefined || sort.dir === FIRST_DIR[sort.column]
        ? undefined
        : sort.dir,
  })

// The Broker summary's segment.
export const summarySegmentOf = (search: StockSearch) =>
  Effect.succeed<Segment>(search.segment ?? "all")

// The search param that names `segment`.
export const summarySegmentSearch = (segment: Segment) =>
  Effect.succeed<StockSearch>({
    segment: segment === "all" ? undefined : segment,
  })

// The chips the tab plots, in order.
export const chipsOf = (search: StockSearch) =>
  Effect.succeed(search.brokers ?? DEFAULT_CHIPS)

// What the Stock picker carries to the next stock: the tab, the range, the
// measure, the filter, the group chips, the Scale and the summary's sort
// and segment, and the Insider tab's filters but its holder and broker. Single
// brokers, the selection, the holdings panels' months, the Insider tab's page,
// its holder and its broker are the stock's own.
export const pickerSearch = Effect.fnUntraced(function* (search: StockSearch) {
  const groups = (yield* chipsOf(search)).filter(isGroup)
  return {
    tab: search.tab,
    range: search.range,
    from: search.from,
    to: search.to,
    measure: search.measure,
    investor: search.investor,
    brokers: (yield* chipsSearch(groups)).brokers,
    scale: search.scale,
    sort: search.sort,
    sortDir: search.sortDir,
    segment: search.segment,
    ...(search.tab === "ownership-changes" &&
      Struct.omit(yield* insiderFilterOf(search), ["holder", "broker"])),
  } satisfies StockSearch
})
