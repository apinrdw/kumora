import { getRouteApi } from "@tanstack/react-router"
import type { WibDate } from "@workspace/relay"
import { Effect } from "effect"
import { useCallback, useMemo } from "react"

import { DailyHolders } from "@/components/stocks/daily-holders"
import { HolderSize } from "@/components/stocks/holder-size"
import { HoldingComposition } from "@/components/stocks/holding-composition"
import { HoldingsBar } from "@/components/stocks/holdings-bar"
import { MajorHolders } from "@/components/stocks/major-holders"
import { ShareholdersComposition } from "@/components/stocks/shareholders-composition"
import type { Month } from "@/domain/holdings"
import {
  holdingsMonth,
  holdingsMonths,
  type MonthPick,
} from "@/lib/holdings-month"
import type { OriginShown, StockSearch } from "@/lib/stock-search"
import type { StockPage } from "@/server/holdings/stock-page"

const route = getRouteApi("/_app/stocks/$code")

// The Holdings tab: its bar with the Holdings month and origin, then the
// stock's KSEI and IDX holdings panels in a grid of one, two or three
// columns, Major holders first.
// Decision: the Holdings tab's monthly panels share one month and one origin
// (apps/dashboard/docs/adr/0186-the-holdings-tabs-monthly-panels-share-one-month-and-one-origin.md)
export function HoldingsTab({
  page,
  setSearch,
}: {
  page: StockPage
  setSearch: (change: StockSearch) => void
}) {
  const search = route.useSearch()
  const { origin = "all", view = "bars" } = search
  const months = useMemo(() => Effect.runSync(holdingsMonths(page)), [page])
  const month = Effect.runSync(holdingsMonth(months, search.month))
  // Stable, as Major holders' memo needs. The newest month is the default,
  // left out of the URL.
  const pick = useMemo(
    (): MonthPick => ({
      months,
      onMonth: (next) =>
        setSearch({ month: next === months.at(-1) ? undefined : next }),
    }),
    [months, setSearch]
  )
  // A stock in no monthly report may still be in IDX's daily one.
  if (month === undefined)
    return page.dailyHolders.some(({ holders }) => holders.length > 0) ? (
      <StockDailyHolders page={page} setSearch={setSearch} />
    ) : (
      <p className="text-muted-foreground">
        No holdings data for {page.code}. Pick another stock.
      </p>
    )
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
  const { holdersDay } = route.useSearch()
  const newest = page.dailyHolders.at(-1)?.dataDate
  // Stable, as Daily holders' memo needs.
  const onDay = useCallback(
    (dataDate: WibDate) =>
      setSearch({ holdersDay: dataDate === newest ? undefined : dataDate }),
    [newest, setSearch]
  )
  return (
    <DailyHolders
      code={page.code}
      days={page.dailyHolders}
      day={holdersDay}
      onDay={onDay}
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
  const { sizeBase = "outstanding", sizeView = "bars" } = route.useSearch()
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
