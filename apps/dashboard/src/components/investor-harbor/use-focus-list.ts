// The Investor Harbor search's stocks and holders as of the map's day, loaded once the page opens and again when the map is read as of a newer day.
import { isRedirect } from "@tanstack/react-router"
import { Effect } from "effect"
import type { WibDate } from "@workspace/relay"
import { useEffect, useMemo, useState } from "react"

import { askAgain, runLoad } from "@/components/run-load"
import type { FocusList } from "@/lib/investor-harbor-find"
import type { InvestorHarborRead } from "@/server/holdings/investor-harbor-schema"
import { investorHarborSearchListFn } from "@/server/stocks/stocks.functions"

export type FocusListState =
  | { readonly _tag: "Loading" }
  | { readonly _tag: "Ready"; readonly list: FocusList }

const LOADING: FocusListState = { _tag: "Loading" }

// `href` is the page the visitor returns to after signing in again: a 401
// arrives as the router's redirect, and sends them there, the list still
// loading. A server function's other failures carry no status, so each is
// asked again (`askAgain`), the search loading meanwhile, and after the last
// try until the page opens again; the page itself still shows.
// `day` is the day the map was read as of, the latest trading day then
// (ADR 0189), undefined with none. A list loaded for another day is never
// shown: the search loads until its own day's list arrives.
export function useFocusList(
  href: string,
  day: WibDate | undefined
): FocusListState {
  const [loaded, setLoaded] = useState<{
    readonly day: WibDate | undefined
    readonly list: FocusList
  }>()
  useEffect(() => {
    const request = Effect.tryPromise({
      try: () => investorHarborSearchListFn({ data: { href, day } }),
      catch: (thrown) => thrown,
    })
    return runLoad(
      Effect.map(
        askAgain(request, (error) => !isRedirect(error)),
        (list) => setLoaded({ day, list })
      ),
      { what: "Investor Harbor search", sessionEnded: isRedirect }
    )
  }, [href, day])
  return useMemo(
    () =>
      loaded === undefined || loaded.day !== day
        ? LOADING
        : { _tag: "Ready", list: loaded.list },
    [loaded, day]
  )
}

// The search list of the map `read`: as of the day it was read as of, so a
// map that moves onto a newer parsed day lists that day's.
export function useMapFocusList(
  href: string,
  read: Pick<InvestorHarborRead, "day">
): FocusListState {
  return useFocusList(href, read.day)
}
