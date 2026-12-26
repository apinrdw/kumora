import { createFileRoute, redirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Schema } from "effect"
import { useCallback, useEffect, useMemo } from "react"

import { StockCodePicker } from "@/components/market-live/stock-code-picker"
import { BrokerInventory } from "@/components/stocks/broker-inventory"
import { DailyHolders } from "@/components/stocks/daily-holders"
import { HolderSize } from "@/components/stocks/holder-size"
import { HoldingComposition } from "@/components/stocks/holding-composition"
import { HoldingsBar } from "@/components/stocks/holdings-bar"
import { InsiderTab } from "@/components/stocks/insider-tab"
import type { ReadTrades } from "@/components/stocks/insider-trades"
import { NetBuyingTable } from "@/components/stocks/net-buying"
import { MajorHolders } from "@/components/stocks/major-holders"
import { ShareholdersComposition } from "@/components/stocks/shareholders-composition"
import { StockHeader } from "@/components/stocks/stock-header"
import { useStockList } from "@/components/stocks/use-stock-list"
import type { Month } from "@/domain/holdings"
import { PageKey } from "@/domain/ownership-changes"
import { headerQuote } from "@/lib/broker-inventory"
import {
  holdingsMonth,
  holdingsMonths,
  type MonthPick,
} from "@/lib/holdings-month"
import { rememberStock } from "@/lib/last-stock"
import {
  chipsOf,
  chipsSearch,
  insiderFilterOf,
  inventoryWindow,
  legacyHoldings,
  lensOf,
  lensSearch,
  scaleOf,
  scaleSearch,
  parseStockSearch,
  pickerSearch,
  selectionOf,
  type OriginShown,
  type StockSearch,
  strayTab,
  summarySegmentOf,
  summarySegmentSearch,
  summarySortOf,
  summarySortSearch,
  type Tab,
  tabSearch,
  windowSearch,
} from "@/lib/stock-search"
import type { BrokerInventoryRead } from "@/server/broker-totals/inventory"
import type { StockPage } from "@/server/holdings/stock-page"
import type { InsiderTabRead } from "@/server/ownership-changes/insider-tab"
import {
  brokerInventoryFn,
  brokerTradesFn,
  ownershipChangesFn,
  stockPageFn,
} from "@/server/stocks/stocks.functions"

// Each tab's own read, and nothing else: Broker inventory never reads the
// holdings. Each read answers not found to a code that isn't a stock's, and
// names the issuer for the header.
type StockPageData = {
  readonly code: StockCode
  readonly issuerName: string | undefined
} & (
  | { readonly tab: "brokers"; readonly inventory: BrokerInventoryRead }
  | { readonly tab: "holdings"; readonly page: StockPage }
  | ({
      readonly tab: "ownership-changes"
      // The viewer may open the admin Disclosure list.
      readonly admin: boolean
    } & InsiderTabRead)
)

const readTrades: ReadTrades = (code, filed) =>
  loadServerFn(() => brokerTradesFn({ data: { code, filed } }))

const decodePageKey = Schema.decodeUnknownSync(PageKey)

const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: "brokers", label: "Broker inventory" },
  { value: "holdings", label: "Holdings" },
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  { value: "ownership-changes", label: "Insider" },
]

export const Route = createFileRoute("/_app/stocks/$code")({
  staticData: {
    feature: "stocks",
    crumbs: ({ code = "" }) =>
      Effect.succeed([{ label: "Stocks" }, { label: code }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseStockSearch(raw)),
  // An old `?tab=brokers` link opens Broker inventory on the URL without it,
  // and an old link's panel month or origin, read into the Holdings month and
  // origin, leaves the URL the same way. `location.search` is the raw search,
  // before validateSearch.
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  beforeLoad: ({ location, params, search }) => {
    if (
      Effect.runSync(strayTab(location.search)) ||
      // Decision: the Holdings tab's monthly panels share one month and one origin
      // (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
      Effect.runSync(legacyHoldings(location.search))
    )
      throw redirect({
        to: "/stocks/$code",
        params,
        search,
        // An old link's panel anchor, such as #major-holders, still scrolls.
        hash: location.hash,
        replace: true,
      })
  },
  // Each tab's params only, so no tab reloads for another's.
  loaderDeps: ({ search }) =>
    search.tab === "holdings"
      ? { tab: search.tab, month: search.month }
      : search.tab === "ownership-changes"
        ? {
            tab: search.tab,
            // The search holds Older or Newer, never both.
            page: decodePageKey({ older: search.older, newer: search.newer }),
            filter: Effect.runSync(insiderFilterOf(search)),
          }
        : {
            tab: "brokers" as const,
            window: Effect.runSync(inventoryWindow(search)),
          },
  // Declared, so the route's type doesn't depend on itself through
  // loadServerFn.
  loader: ({ params, deps }): Promise<StockPageData> =>
    runLoader<StockPageData>(
      deps.tab === "holdings"
        ? Effect.map(
            loadServerFn(() =>
              stockPageFn({ data: { code: params.code, month: deps.month } })
            ),
            (page) => ({
              code: page.code,
              issuerName: page.issuerName,
              tab: "holdings",
              page,
            })
          )
        : deps.tab === "ownership-changes"
          ? Effect.map(
              loadServerFn(() =>
                ownershipChangesFn({
                  data: {
                    code: params.code,
                    page: deps.page,
                    filter: deps.filter,
                  },
                })
              ),
              (read) => ({ ...read, tab: "ownership-changes" })
            )
          : Effect.map(
              loadServerFn(() =>
                brokerInventoryFn({
                  data: { code: params.code, window: deps.window },
                })
              ),
              ({ code, read, issuerName }) => ({
                code,
                issuerName,
                tab: "brokers",
                inventory: read,
              })
            )
    ),
  head: ({ params }) => ({
    meta: [{ title: `${params.code} · KUMORA Terminal` }],
  }),
  component: StockPageView,
})

function StockPageView() {
  const data: StockPageData = Route.useLoaderData()
  const { code, issuerName } = data
  const search = Route.useSearch()
  const tab = data.tab
  const inventory = data.tab === "brokers" ? data.inventory : undefined
  const navigate = Route.useNavigate()
  // Stable while their params are, so the tab's figures recompute only when
  // one changes.
  const lens = useMemo(
    () =>
      Effect.runSync(
        lensOf({ measure: search.measure, investor: search.investor })
      ),
    [search.measure, search.investor]
  )
  const chips = useMemo(
    () => Effect.runSync(chipsOf({ brokers: search.brokers })),
    [search.brokers]
  )
  const sort = useMemo(
    () =>
      Effect.runSync(
        summarySortOf({ sort: search.sort, sortDir: search.sortDir })
      ),
    [search.sort, search.sortDir]
  )
  // Dropped while it reaches outside the read's days.
  const selection = useMemo(
    () =>
      inventory === undefined
        ? undefined
        : Effect.runSync(
            selectionOf(
              { selFrom: search.selFrom, selTo: search.selTo },
              inventory.days
            )
          ),
    [inventory, search.selFrom, search.selTo]
  )
  const scale = Effect.runSync(scaleOf({ scale: search.scale }))
  const segment = Effect.runSync(summarySegmentOf({ segment: search.segment }))
  const range = Effect.runSync(inventoryWindow(search))
  const list = useStockList(`/stocks/${code}`)
  // Bare /stocks opens it next time.
  useEffect(() => {
    clientRuntime.runFork(rememberStock(code))
  }, [code])
  // Each control changes its own search param, at its default left out.
  const setSearch = useCallback(
    (change: StockSearch) =>
      void navigate({
        search: (previous: StockSearch) => ({ ...previous, ...change }),
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  )
  // A link's selection that falls outside the read's days leaves the URL.
  const staleSelection =
    inventory !== undefined &&
    search.selFrom !== undefined &&
    selection === undefined
  useEffect(() => {
    if (staleSelection) setSearch({ selFrom: undefined, selTo: undefined })
  }, [staleSelection, setSearch])
  return (
    // Both tabs take the page's full width: Broker inventory for a long
    // range's days (apinrdw/kumora#421, "Amended 2026-11-16"), Holdings for
    // its panels' grid.
    <div className="mx-auto flex w-full flex-col gap-4 py-2">
      <StockHeader
        code={code}
        issuerName={issuerName}
        quote={inventory && Effect.runSync(headerQuote(inventory, range))}
        picker={
          <StockCodePicker
            list={list}
            label="Stock"
            placeholder="Switch stock"
            className="w-full sm:w-72"
            onPick={(picked) =>
              void navigate({
                to: "/stocks/$code",
                params: { code: picked },
                search: Effect.runSync(pickerSearch(search)),
              })
            }
          />
        }
      />
      <div
        role="tablist"
        aria-label="Stock views"
        className="flex gap-4 border-b border-border text-[13px]"
      >
        {TABS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={value === tab}
            onClick={() => setSearch(Effect.runSync(tabSearch(value)))}
            className={cn(
              "-mb-px border-b-2 py-2",
              value === tab
                ? "border-foreground font-semibold text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {inventory !== undefined ? (
        <BrokerInventory
          code={code}
          read={inventory}
          window={range}
          lens={lens}
          chips={chips}
          selection={selection}
          onWindow={(window) => setSearch(Effect.runSync(windowSearch(window)))}
          onLens={(next) => setSearch(Effect.runSync(lensSearch(next)))}
          onChips={(next) => setSearch(Effect.runSync(chipsSearch(next)))}
          order={{
            sort,
            onSort: (next) =>
              setSearch(Effect.runSync(summarySortSearch(next))),
            segment,
            onSegment: (next) =>
              setSearch(Effect.runSync(summarySegmentSearch(next))),
          }}
          scale={scale}
          onScale={(next) => setSearch(Effect.runSync(scaleSearch(next)))}
          onSelection={(span) =>
            setSearch({
              selFrom: span && inventory.days[span[0]],
              selTo: span && inventory.days[span[1]],
            })
          }
        />
      ) : data.tab === "holdings" ? (
        <Holdings page={data.page} setSearch={setSearch} />
      ) : (
        data.tab === "ownership-changes" && (
          <>
            {data.netBuying !== undefined && (
              <NetBuyingTable netBuying={data.netBuying} holder={data.holder} />
            )}
            <InsiderTab
              code={code}
              page={data.changes}
              built={data.built}
              admin={data.admin}
              filter={Effect.runSync(insiderFilterOf(search))}
              holder={data.holder}
              setSearch={setSearch}
              readTrades={readTrades}
            />
          </>
        )
      )}
    </div>
  )
}

// The Holdings tab: its bar with the Holdings month and origin, then the
// stock's KSEI and IDX holdings panels in a grid of one, two or three
// columns, Major holders first.
// Decision: the Holdings tab's monthly panels share one month and one origin
// (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
function Holdings({
  page,
  setSearch,
}: {
  page: StockPage
  setSearch: (change: StockSearch) => void
}) {
  const search = Route.useSearch()
  const { origin = "all", view = "bars" } = search
  const months = useMemo(() => Effect.runSync(holdingsMonths(page)), [page])
  const month = Effect.runSync(holdingsMonth(months, search.month))
  // A stock in no monthly report may still be in IDX's daily one.
  if (month === undefined)
    return page.dailyHolders.some(({ holders }) => holders.length > 0) ? (
      <StockDailyHolders page={page} setSearch={setSearch} />
    ) : (
      <p className="text-muted-foreground">
        No holdings data for {page.code}. Pick another stock.
      </p>
    )
  // The newest month is the default, left out of the URL.
  const pick: MonthPick = {
    months,
    onMonth: (next) =>
      setSearch({ month: next === months.at(-1) ? undefined : next }),
  }
  return (
    <>
      <HoldingsBar
        pick={pick}
        month={month}
        origin={origin}
        onOrigin={(next) => setSearch({ origin: next })}
      />
      <div className="grid grid-cols-1 items-start gap-4 min-[80rem]:grid-cols-2 min-[160rem]:grid-cols-3">
        <div className="col-span-full min-[160rem]:col-span-2">
          <StockMajorHolders page={page} month={month} pick={pick} />
        </div>
        <ShareholdersComposition
          page={page}
          origin={origin}
          holdingsMonth={month}
        />
        <StockHolderSize
          page={page}
          month={month}
          origin={origin}
          setSearch={setSearch}
        />
        {page.series.length > 0 && (
          <div className="col-span-full min-[160rem]:col-span-2">
            <HoldingComposition
              key={page.code}
              series={page.series}
              holdingsMonth={month}
              origin={origin}
              view={view}
              pick={pick}
              onView={(next) =>
                setSearch({ view: next === "bars" ? undefined : next })
              }
            />
          </div>
        )}
        <div className="col-span-full">
          <StockDailyHolders page={page} setSearch={setSearch} />
        </div>
      </div>
    </>
  )
}

function StockMajorHolders({
  page,
  month,
  pick,
}: {
  page: StockPage
  month: Month
  pick: MonthPick
}) {
  return (
    <MajorHolders
      code={page.code}
      months={page.majorHolders}
      holdingsMonth={month}
      pick={pick}
    />
  )
}

// Daily holders with its day param, left out for the newest parsed day.
function StockDailyHolders({
  page,
  setSearch,
}: {
  page: StockPage
  setSearch: (change: StockSearch) => void
}) {
  const { holdersDay } = Route.useSearch()
  const newest = page.dailyHolders.at(-1)?.dataDate
  return (
    <DailyHolders
      code={page.code}
      days={page.dailyHolders}
      day={holdersDay}
      onDay={(dataDate) =>
        setSearch({
          holdersDay: dataDate === newest ? undefined : dataDate,
        })
      }
    />
  )
}

// Holder size with its denominator and view params.
function StockHolderSize({
  page,
  month,
  origin,
  setSearch,
}: {
  page: StockPage
  month: Month
  origin: OriginShown
  setSearch: (change: StockSearch) => void
}) {
  const { sizeBase = "outstanding", sizeView = "bars" } = Route.useSearch()
  return (
    <HolderSize
      code={page.code}
      months={page.holderSize}
      holdingsMonth={month}
      origin={origin}
      denominator={sizeBase}
      view={sizeView}
      onDenominator={(denominator) =>
        setSearch({
          sizeBase: denominator === "outstanding" ? undefined : denominator,
        })
      }
      onView={(next) =>
        setSearch({ sizeView: next === "bars" ? undefined : next })
      }
    />
  )
}
