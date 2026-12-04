import { createFileRoute } from "@tanstack/react-router"
import { loadServerFn, runLoader } from "@workspace/server/loader"
import { Effect } from "effect"
import { useCallback, useMemo } from "react"

import { InvestorTidesPage } from "@/components/investor-tides/investor-tides"
import { investorTidesView } from "@/lib/investor-tides"
import {
  directionOf,
  directionSearch,
  filterOf,
  type InvestorTidesSearch,
  kindSearch,
  moveSearch,
  parseInvestorTidesSearch,
  periodSearch,
  selectionOf,
} from "@/lib/investor-tides-search"
import type { InvestorTidesRead } from "@/server/holdings/investor-tides"
import { investorTidesFn } from "@/server/stocks/stocks.functions"

export const Route = createFileRoute("/_app/investor-tides")({
  staticData: {
    feature: "stocks",
    crumbs: () => Effect.succeed([{ label: "Investor Tides" }]),
  },
  validateSearch: (raw: Record<string, unknown>) =>
    Effect.runSync(parseInvestorTidesSearch(raw)),
  // The filters, the search and the picked stock narrow the rows already
  // read, and the other kind's period waits in the URL for the toggle.
  loaderDeps: ({ search }) => ({
    selection: Effect.runSync(selectionOf(search)),
  }),
  // Declared, so the route's type doesn't depend on itself through
  // loadServerFn.
  loader: ({ deps }): Promise<InvestorTidesRead> =>
    runLoader(loadServerFn(() => investorTidesFn({ data: deps.selection }))),
  head: () => ({ meta: [{ title: "Investor Tides · KUMORA Terminal" }] }),
  component: InvestorTidesRoute,
})

function InvestorTidesRoute() {
  const read: InvestorTidesRead = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const moves = useMemo(() => Effect.runSync(investorTidesView(read)), [read])
  // Each control changes its own search param, at its default left out.
  const setSearch = useCallback(
    (change: InvestorTidesSearch) =>
      void navigate({
        search: (previous: InvestorTidesSearch) => ({ ...previous, ...change }),
        replace: true,
        resetScroll: false,
      }),
    [navigate]
  )
  return (
    <InvestorTidesPage
      kind={read.kind}
      moves={moves}
      direction={Effect.runSync(directionOf(search))}
      filter={Effect.runSync(filterOf(search))}
      search={search.q ?? ""}
      stock={search.stock}
      onDirection={(next) => setSearch(Effect.runSync(directionSearch(next)))}
      onFilter={(next) => setSearch({ move: Effect.runSync(moveSearch(next)) })}
      onSearch={(next) => setSearch({ q: next === "" ? undefined : next })}
      // A picked stock belongs to its period: another period, or the other
      // kind, drops it.
      onPeriod={(period) =>
        setSearch({
          ...Effect.runSync(periodSearch(read.kind, period, read.periods)),
          stock: undefined,
        })
      }
      onKind={(kind) =>
        setSearch({ ...Effect.runSync(kindSearch(kind)), stock: undefined })
      }
      onStock={(stock) => setSearch({ stock })}
    />
  )
}
