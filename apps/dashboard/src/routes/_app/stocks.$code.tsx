import { createFileRoute, redirect } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import type { StockCode } from "@workspace/relay"
import { cn } from "@workspace/ui/lib/utils"
import { Effect, Schema } from "effect"
import { useCallback, useEffect, useMemo } from "react"

import { StockCodePicker } from "@/components/market-live/stock-code-picker"
import { BrokerInventory } from "@/components/stocks/broker-inventory"
import { StockHeader } from "@/components/stocks/stock-header"
import { holdingsTab, insiderTab } from "@/components/stocks/stock-tabs"
import { useStockListOnDemand } from "@/components/stocks/use-stock-list"
import { PageKey } from "@/domain/ownership-changes"
import { headerQuote } from "@/lib/broker-inventory"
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
      ? // Not the Holdings month: the read has every month, and the tab picks.
        { tab: search.tab }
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
  // Holdings and Insider wait for their tab's file beside their read, so a
  // switch to one goes from the tab before to the whole new one.
  //
  // Declared, so the route's type doesn't depend on itself through
  // loadServerFn.
  loader: ({ params, deps, preload }): Promise<StockPageData> =>
    runLoader<StockPageData>(
      deps.tab === "holdings"
        ? Effect.map(
            loadServerFn(() =>
              stockPageFn({ data: { code: params.code } })
            ).pipe(holdingsTab.beside(preload)),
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
              ).pipe(insiderTab.beside(preload)),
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
  const [list, loadList] = useStockListOnDemand()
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
            onFocus={() => loadList(`/stocks/${code}`)}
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
        <holdingsTab.View page={data.page} setSearch={setSearch} />
      ) : (
        data.tab === "ownership-changes" && (
          <insiderTab.View read={data} setSearch={setSearch} />
        )
      )}
    </div>
  )
}
