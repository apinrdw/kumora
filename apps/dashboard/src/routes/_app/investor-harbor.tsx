import { createFileRoute, redirect, useLocation } from "@tanstack/react-router"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useMemo, useState } from "react"

import { InvestorHarborPage } from "@/components/investor-harbor/investor-harbor"
import { useMapFocusList } from "@/components/investor-harbor/use-focus-list"
import { investorHarborView } from "@/lib/investor-harbor"
import {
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
  loaderDeps: ({ search }) => ({ query: Effect.runSync(queryOf(search)) }),
  // The return type is declared, so the route's type doesn't depend on
  // itself through loadServerFn.
  //
  // A holder focus the read took under another key opens under that key,
  // in place of this entry.
  //
  // Decision: Investor Harbor matches holders across stocks and reports by
  // holder key (apps/dashboard/docs/adr/0143-investor-harbor-matches-holders-across-stocks-and-reports-by-holder-key.md)
  loader: ({ deps }): Promise<InvestorHarborRead> =>
    runLoader(loadServerFn(() => investorHarborFn({ data: deps.query }))).then(
      (read) => {
        const holder = Effect.runSync(resolvedHolder(deps.query, read))
        if (holder !== undefined)
          throw redirect({
            to: "/investor-harbor",
            search: (previous) => ({ ...previous, holder }),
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
  const map = useMemo(() => Effect.runSync(investorHarborView(read)), [read])
  const list = useMapFocusList(opened, read, search.day)
  return (
    <InvestorHarborPage
      map={map}
      list={list}
      // A new focus is a new entry, so back returns to the one before; it
      // clears the focus before it and keeps the day.
      onRefocus={(refocus) =>
        void navigate({
          search: (previous) => Effect.runSync(refocused(previous, refocus)),
        })
      }
      // A new day is a new entry too, and keeps the focus.
      onDay={(day) =>
        void navigate({ search: (previous) => ({ ...previous, day }) })
      }
      // A filter, so a new entry too; it hides the map's Off list nodes
      // and its Off list rows. The page stays where it is scrolled to.
      showOffList={search.offList !== "hide"}
      onShowOffList={(shown) =>
        void navigate({
          search: (previous) => ({
            ...previous,
            offList: shown ? undefined : "hide",
          }),
          resetScroll: false,
        })
      }
    />
  )
}
