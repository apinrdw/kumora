# The Stock page opens on Broker inventory

The Stock page opened on its holdings panels, and `?tab=brokers` named Broker inventory (spec apinrdw/kumora#437). A member who opens a stock usually wants its Broker inventory, so spec apinrdw/kumora#925 makes Broker inventory the page's first tab: `/stocks/<code>` with no `tab` opens it, and Holdings is `?tab=holdings`, the only `tab` the URL holds. A link from before, `?tab=brokers`, is redirected to the URL without its `tab` and keeps its other params, so a shared link still opens Broker inventory; any other `tab` that doesn't parse is sent there too. Each tab's server function names its own sign-in return path, so a member signed out on Holdings comes back to Holdings. The loader runs only the open tab's read: Broker inventory never reads the holdings.

Rejected:

- Keeping `?tab=brokers` as a second name for the first tab: two URLs for one view, and the bare URL would mean different things in old and new links.
- Dropping a stray `tab` silently, without a redirect: the old link's `tab` would stay in the address bar and in every link copied from it.

Undoing it means a `tab` for Broker inventory again, the redirect turned around for `?tab=holdings` links shared since, and the e2e tests that open either tab by URL (`apps/e2e/tests/stocks.spec.ts`).

Sites:

- `apps/dashboard/src/lib/stock-search.ts`
- `apps/dashboard/src/routes/_app/stocks.$code.tsx`
- `apps/dashboard/src/server/stocks/stocks.ts`

Source: apinrdw/kumora#925
