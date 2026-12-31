# The Holdings tab's monthly panels share one month and one origin

Each monthly panel of the Stock page's Holdings tab (Shareholders composition, Holder size, Holding composition, Major holders) had its own month tabs and, but for Major holders, its own origin switch, kept in its own search params (`month`, `sizeMonth`, `holdersMonth`; `panel`, `sizeOrigin`, `chart`). The four reports have different month lists, so the panels could disagree on the month they showed, and three rows of month chips took most of a panel each. The tab now has one Holdings month and one origin, in a bar that stays on screen above the panels: `month` and `origin` in the URL, each left out at its default (the newest month any of the four reports has the stock in; combined, which the bar labels All). The bar offers every month any of those reports has the stock in. Each monthly panel shows its own report's month at or before the Holdings month and says when that is an earlier month; a panel whose report has no month at or before it says so. A month a panel can't split by origin shows combined holdings and says why. Daily holders keeps its own trading day. The page's read holds every month of each monthly report, Shareholders composition's too, and the browser picks each panel's month by the rules in `lib/holdings-month.ts`, so picking a month reads nothing (apinrdw/kumora#1298). An old link's panel params are read into `month` and `origin` (`month`, then `holdersMonth`, then `sizeMonth`; `origin`, then `panel`, `sizeOrigin`, `chart`) and the link is redirected to the URL without them, so Investor Tides' links and links shared before keep their month and origin.

Rejected:

- Keeping each panel's month, as a compact select: the panels still disagree, and comparing one month across reports still takes three picks.
- A shared month with a per-panel override: two ways to set one panel's month, and a URL that can hold both.
- Offering only the months every report has: a stock new to one report would hide its newer months in the others.

Undoing it means the per-panel params again, the redirect turned off for links shared since, a read of the page for each month picked, and the e2e tests that set a month or origin by URL (`apps/e2e/tests/stocks-holdings.spec.ts`, `apps/e2e/tests/investor-tides.spec.ts`).

Sites:

- `apps/dashboard/src/lib/stock-search.ts`
- `apps/dashboard/src/lib/holdings-month.ts`
- `apps/dashboard/src/routes/_app/stocks.$code.tsx`
- `apps/dashboard/src/components/stocks/holdings-tab.tsx`
- `apps/dashboard/src/server/holdings/stock-page.ts`
- `apps/dashboard/src/components/investor-tides/investor-tides.tsx`

Source: apinrdw/kumora#1079
