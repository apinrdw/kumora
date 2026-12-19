import { createFileRoute, redirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect } from "effect"
import { useCallback, useEffect, useMemo } from "react"

import { StockCodePicker } from "@/components/market-live/stock-code-picker"
import { monthOf } from "@/domain/holdings"
import { BrokerInventory } from "@/components/stocks/broker-inventory"
import { DailyHolders } from "@/components/stocks/daily-holders"
import { HolderSize } from "@/components/stocks/holder-size"
import { HoldingComposition } from "@/components/stocks/holding-composition"
import { MajorHolders } from "@/components/stocks/major-holders"
import { ShareholdersComposition } from "@/components/stocks/shareholders-composition"
import { StockHeader } from "@/components/stocks/stock-header"
import { useStockList } from "@/components/stocks/use-stock-list"
import { headerQuote } from "@/lib/broker-inventory"
import { rememberStock } from "@/lib/last-stock"
import {
  chipsOf,
  chipsSearch,
  inventoryWindow,
  lensOf,
  lensSearch,
  scaleOf,
  scaleSearch,
  parseStockSearch,
  pickerSearch,
  selectionOf,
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
import {
  brokerInventoryFn,
  stockPageFn,
} from "@/server/stocks/stocks.functions"

// Each tab's own read, and nothing else: Broker inventory never reads the
// holdings. Either read answers not found to a code that isn't a stock's,
// and names the issuer for the header.
type StockPageData = {
  readonly code: StockCode
  readonly issuerName: string | undefined
} & (
  | { readonly tab: "brokers"; readonly inventory: BrokerInventoryRead }
  | { readonly tab: "holdings"; readonly page: StockPage }
)

const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: "brokers", label: "Broker inventory" },
  { value: "holdings", label: "Holdings" },
]

export const Route = createFileRoute("/_app/stocks/$code")({
  staticData: {
    feature: "stocks",
    crumbs: ({ code = "" }) =>
      Effect.succeed([{ label: "Stocks" }, { label: code }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseStockSearch(raw)),
  // An old `?tab=brokers` link opens Broker inventory on the URL without it.
  // `location.search` is the raw search, before validateSearch.
  // Decision: the Stock page opens on Broker inventory, Holdings at ?tab=holdings
  // (apps/dashboard/docs/adr/0172-the-stock-page-opens-on-broker-inventory.md)
  beforeLoad: ({ location, params, search }) => {
    if (Effect.runSync(strayTab(location.search)))
      throw redirect({ to: "/stocks/$code", params, search, replace: true })
  },
  // Each tab's params only, so neither tab reloads for the other's.
  loaderDeps: ({ search }) =>
    search.tab === "holdings"
      ? { tab: search.tab, month: search.month }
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
    // The Broker inventory tab takes the page's full width, for a
    // long range's days. See apinrdw/kumora#421, "Amended 2026-11-16".
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-4 py-2",
        tab === "holdings" && "max-w-[1080px]"
      )}
    >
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
      ) : (
        data.tab === "holdings" && (
          <Holdings page={data.page} setSearch={setSearch} />
        )
      )}
    </div>
  )
}

// The Holdings tab: the stock's KSEI and IDX holdings panels.
function Holdings({
  page,
  setSearch,
}: {
  page: StockPage
  setSearch: (change: StockSearch) => void
}) {
  const { panel = "all", chart = "all", view = "bars" } = Route.useSearch()
  const newest = page.months.filter(({ held }) => held).at(-1)?.dataDate
  const newestSize = page.holderSize
    .filter(({ holding }) => holding !== undefined)
    .at(-1)?.dataDate
  // A stock any source has, even one with no composition.
  const known =
    page.composition !== undefined ||
    page.inKsei ||
    newestSize !== undefined ||
    page.majorHolders.some(({ holders }) => holders.length > 0) ||
    page.dailyHolders.some(({ holders }) => holders.length > 0)
  return (
    <>
      {page.composition === undefined ? (
        <p className="text-muted-foreground">
          {known
            ? `${page.code} isn't in IDX's classification report, so its shareholders composition isn't shown.`
            : `No holdings data for ${page.code}. Pick another stock.`}
        </p>
      ) : (
        <ShareholdersComposition
          page={{ ...page, composition: page.composition }}
          origin={panel}
          onMonth={(dataDate) =>
            setSearch({
              month:
                dataDate === newest
                  ? undefined
                  : Effect.runSync(monthOf(dataDate)),
            })
          }
          onOrigin={(origin) =>
            setSearch({ panel: origin === "all" ? undefined : origin })
          }
        />
      )}
      {known && (
        <StockHolderSize
          page={page}
          newest={newestSize}
          setSearch={setSearch}
        />
      )}
      {page.series.length > 0 && (
        <HoldingComposition
          key={page.code}
          series={page.series}
          origin={chart}
          view={view}
          onOrigin={(origin) =>
            setSearch({ chart: origin === "all" ? undefined : origin })
          }
          onView={(next) =>
            setSearch({ view: next === "bars" ? undefined : next })
          }
        />
      )}
      {known && <StockMajorHolders page={page} setSearch={setSearch} />}
      {known && <StockDailyHolders page={page} setSearch={setSearch} />}
    </>
  )
}

// Major holders with its month param, left out for its newest held month.
function StockMajorHolders({
  page,
  setSearch,
}: {
  page: StockPage
  setSearch: (change: StockSearch) => void
}) {
  const { holdersMonth } = Route.useSearch()
  const newest = page.majorHolders
    .filter(({ holders }) => holders.length > 0)
    .at(-1)?.dataDate
  return (
    <MajorHolders
      code={page.code}
      months={page.majorHolders}
      month={holdersMonth}
      onMonth={(dataDate) =>
        setSearch({
          holdersMonth:
            dataDate === newest ? undefined : Effect.runSync(monthOf(dataDate)),
        })
      }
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

// Holder size with its search params. `newest` is its newest held month.
function StockHolderSize({
  page,
  newest,
  setSearch,
}: {
  page: StockPage
  newest: string | undefined
  setSearch: (change: StockSearch) => void
}) {
  const {
    sizeMonth,
    sizeOrigin = "all",
    sizeBase = "outstanding",
    sizeView = "bars",
  } = Route.useSearch()
  return (
    <HolderSize
      code={page.code}
      months={page.holderSize}
      month={sizeMonth}
      origin={sizeOrigin}
      denominator={sizeBase}
      view={sizeView}
      onMonth={(dataDate) =>
        setSearch({
          sizeMonth:
            dataDate === newest ? undefined : Effect.runSync(monthOf(dataDate)),
        })
      }
      onOrigin={(origin) =>
        setSearch({ sizeOrigin: origin === "all" ? undefined : origin })
      }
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
