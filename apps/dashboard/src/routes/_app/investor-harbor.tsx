import { createFileRoute, redirect, useLocation } from "@tanstack/react-router"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useMemo, useState } from "react"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { useMapFocusList } from "@/components/investor-harbor/use-focus-list"
import { investorHarborView } from "@/lib/investor-harbor"
import {
  defaultFocus,
  type InvestorHarborSearch,
  parseInvestorHarborSearch,
  queryOf,
  refocused,
  resolvedHolder,
} from "@/lib/investor-harbor-search"
import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"
import { investorHarborFn } from "@/server/stocks/stocks.functions"

export const Route = createFileRoute("/_app/investor-harbor")({
  staticData: {
    feature: "stocks",
    crumbs: () => Effect.succeed([{ label: "Investor Harbor" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseInvestorHarborSearch(raw)),
  // A URL naming no focus opens the default stock's map, and one naming a day
  // opens the latest's, in place of this entry, so Back doesn't return to it.
  //
  // Decision: Investor Harbor shows only the latest trading day
  // (apps/dashboard/docs/adr/0184-investor-harbor-shows-only-the-latest-trading-day.md)
  beforeLoad: ({ search, location }) => {
    const focused = Effect.runSync(defaultFocus(search))
    if (
      focused !== undefined ||
      new URLSearchParams(location.searchStr).has("day")
    )
      throw redirect({
        to: "/investor-harbor",
        search: focused ?? search,
        replace: true,
      })
  },
  loaderDeps: ({ search }) => ({ query: Effect.runSync(queryOf(search)) }),
  // The return type is declared, so the route's type doesn't depend on
  // itself through loadServerFn.
  //
  // A holder focus the read took another way opens that way, in place of
  // this entry.
  //
  // Decision: Investor Harbor matches holders across stocks and reports by
  // holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
  loader: ({ deps }): Promise<InvestorHarborRead> =>
    runLoader(loadServerFn(() => investorHarborFn({ data: deps.query }))).then(
      (read) => {
        const resolved = Effect.runSync(resolvedHolder(deps.query, read))
        if (resolved !== undefined)
          throw redirect({
            to: "/investor-harbor",
            search: (previous) => ({ ...previous, ...resolved }),
            replace: true,
          })
        return read
      }
    ),
  head: () => ({ meta: [{ title: "Investor Harbor · KUMORA Terminal" }] }),
  component: InvestorHarborRoute,
})

function InvestorHarborRoute() {
  const read: InvestorHarborRead = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  // The page the search's sign-in returns to: the one it opened on, so a
  // refocus doesn't load the list again.
  const [opened] = useState(
    useLocation({ select: (location) => location.href })
  )
  const filter = (set: Pick<InvestorHarborSearch, "offList" | "owners">) =>
    void navigate({
      search: (previous) => ({ ...previous, ...set }),
      resetScroll: false,
    })
  const map = useMemo(() => Effect.runSync(investorHarborView(read)), [read])
  const list = useMapFocusList(opened, read)
  return (
    <InvestorHarborPage
      map={map}
      list={list}
      // A new focus is a new entry, so back returns to the one before; it
      // clears the focus before it.
      onRefocus={(refocus) =>
        void navigate({
          search: (previous) => Effect.runSync(refocused(previous, refocus)),
        })
      }
      // Filters, so each a new entry too, and the page stays where it is
      // scrolled to. The Off list's hides the map's nodes and its rows, the
      // ultimate beneficial owners' the map's nodes and marks alone.
      showOffList={search.offList !== "hide"}
      onShowOffList={(shown) => filter({ offList: shown ? undefined : "hide" })}
      showOwners={search.owners !== "hide"}
      onShowOwners={(shown) => filter({ owners: shown ? undefined : "hide" })}
    />
  )
}
