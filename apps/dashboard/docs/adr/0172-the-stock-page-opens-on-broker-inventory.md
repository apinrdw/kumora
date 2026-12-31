# The Stock page opens on Broker inventory

The Stock page opened on its holdings panels, and `?tab=brokers` named Broker inventory (spec apinrdw/kumora#437). A member who opens a stock usually wants its Broker inventory, so spec apinrdw/kumora#925 makes Broker inventory the page's first tab: `/stocks/<code>` with no `tab` opens it, and Holdings is `?tab=holdings`, the first `tab` the URL held. A link from before, `?tab=brokers`, is redirected to the URL without its `tab` and keeps its other params, so a shared link still opens Broker inventory; any other `tab` that doesn't parse is sent there too. A link that holds a Holdings panel's param (`month`, `origin`, `view`, `sizeBase`, `sizeView`, `holdersDay`, or one from before the panels shared a month and an origin: `panel`, `chart`, `sizeMonth`, `sizeOrigin`, `holdersMonth`) opens Holdings, with or without its `tab`: the URL parser reads such a param as `?tab=holdings`, so the router writes the `tab` into the URL, and a link to a panel, such as Investor Tides' to Daily holders, or a Holdings link shared before this change, can't open Broker inventory, where the panel isn't. Opening Broker inventory leaves those params behind for the same reason. Each tab's server function names its own sign-in return path, so a member signed out on Holdings comes back to Holdings. The loader runs only the open tab's read: Broker inventory never reads the holdings.

Spec apinrdw/kumora#1150 adds a third tab, Insider, at `?tab=ownership-changes`, named after its data as Holdings is; Broker inventory stays the first tab and the bare URL. Its params, the page keys (`older`, `newer`) and the filters (`source`, `role`, `hasBuy`, `hasSell`, `holder`, `broker`), are kept only with its `tab`: unlike a Holdings panel's, they don't open it, since a page key from one stock means nothing on another link, and every other tab leaves all eight behind. Opening Insider leaves the Holdings panels' params behind, as Broker inventory does. Its loader reads only its own server function, so neither other tab reloads for it, and it for neither.

Rejected:

- Keeping `?tab=brokers` as a second name for the first tab: two URLs for one view, and the bare URL would mean different things in old and new links.
- Dropping a stray `tab` silently, without a redirect: the old link's `tab` would stay in the address bar and in every link copied from it.
- Each link to a panel naming `tab=holdings` itself: one link that forgets it opens a tab without the panel, as Investor Tides' links did when this change first landed.

Undoing it means a `tab` for Broker inventory again (Insider keeps its own), the redirect turned around for `?tab=holdings` links shared since, and the e2e tests that open either tab by URL (`apps/e2e/tests/stocks-*.spec.ts`), and Investor Tides' links to Holdings panels, which name the tab themselves.

Sites:

- `apps/dashboard/src/lib/stock-search.ts`
- `apps/dashboard/src/routes/_app/stocks.$code.tsx`
- `apps/dashboard/src/server/stocks/stocks.ts`
- `apps/dashboard/src/components/investor-tides/investor-tides.tsx`

Source: apinrdw/kumora#925, refined by apinrdw/kumora#1150
