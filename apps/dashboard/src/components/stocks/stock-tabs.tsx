// The Stock page's tabs whose code loads when they open: Broker inventory, the
// one a bare link opens, is in the page's own file.
import { clientRuntime } from "@workspace/client"
import { Effect } from "effect"
import { type ComponentType, lazy, useState } from "react"

import { loadChartFile } from "@/lib/chart-file"

// A tab's component, and what has the route's loader wait for its file.
//
// Not the router's `lazyRouteComponent`: `lib/chart-file.ts` says why.
const makeTab = Effect.fnUntraced(function* <P extends object>(
  importFile: () => Promise<ComponentType<P>>
) {
  let loaded: ComponentType<P> | undefined
  const kept = <E,>(load: Effect.Effect<ComponentType<P>, E>) =>
    Effect.tap(load, (Component) =>
      Effect.sync(() => {
        loaded = Component
      })
    )
  const open = kept(loadChartFile(importFile))
  const Late = lazy(() =>
    clientRuntime.runPromise(
      Effect.map(open, (Component) => ({ default: Component }))
    )
  )
  // A `lazy` suspends for a moment even when its file is here, so it is only
  // for a page that no loader ran on in the browser: a direct link's, which
  // keeps the server's HTML until the file lands. No Suspense goes around it,
  // or the server could stream its fallback first. In state, so the tab isn't
  // remounted once the file is here.
  function View(props: P) {
    const [Component] = useState<ComponentType<P>>(() => loaded ?? Late)
    return <Component {...props} />
  }
  // The read, once the file is here too. A preload leaves a missing file to
  // the visit: a hovered link must not reload the page.
  const beside =
    (preload: boolean) =>
    <A, E>(read: Effect.Effect<A, E>) =>
      Effect.zipWith(
        read,
        preload
          ? Effect.ignore(kept(Effect.tryPromise(importFile)))
          : Effect.orDie(open),
        (answer) => answer,
        { concurrent: true }
      )
  return { View, beside }
})

export const holdingsTab = Effect.runSync(
  makeTab(() =>
    import("@/components/stocks/holdings-tab").then((file) => file.HoldingsTab)
  )
)
export const insiderTab = Effect.runSync(
  makeTab(() =>
    import("@/components/stocks/insider-panels").then(
      (file) => file.InsiderPanels
    )
  )
)
