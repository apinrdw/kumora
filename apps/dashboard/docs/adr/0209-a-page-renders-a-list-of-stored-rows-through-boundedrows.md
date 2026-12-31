# A page renders a list of stored rows through BoundedRows

What a panel's server render holds of its rows has one bound, beside the budget of the rows it reads (ADR 0133). A list of stored rows is rendered through `BoundedRows` (`components/k/bounded-rows.tsx`): the server renders the list's first 200 rows, and the browser renders every row once the page hydrates. So the server render holds 200 rows of a list, whatever its length. Rendered whole, a day at the cap (8,000 holders of a securities account each) took more than a Worker's 128 MiB in React's server render alone (apinrdw/kumora#673's review). The browser has no such limit, and the owner chose on 2026-11-25 that it renders the rest with no button to click, so a real day isn't cut: Investor Tides has over 263 lines on every real day. Through it go:

- Daily holders' table, as one list: each holder, a listed one's securities accounts under it, then the earlier holders under their heading;
- Major holders' table, whose month columns were once its Every month grid. Its server render holds as many rows as fit 6,000 month cells, so fewer for more months (100 rows of 60 months), and works out a row's cells when it renders the row (`cellsOf` in `lib/every-month.ts`): every row's cells at once are holders times months, which no row budget bounds;
- Investor Tides' table and its Entered or left list (ADR 0134);
- Investor Harbor's holder rows, and the securities accounts under them, which share one bound across the rows (apinrdw/kumora#1053), its holder moves, ultimate beneficial owners, the stocks that report them, Off list, a custodian focus's other custodians and its book (apinrdw/kumora#733). A selected node's details list its other holdings or other holders plainly: no node is selected until the page has hydrated, so the server never renders them;
- every `KDataTable` (`components/k/data-table.tsx`), whose rows are often a read's;
- the Disclosures page's run log, its days sharing one bound (apinrdw/kumora#857), its attention items (apinrdw/kumora#861) and the waiting and the unavailable attachments of a day's detail (apinrdw/kumora#855);
- an admin page's day log, its days sharing one bound (apinrdw/kumora#829);
- the lists of an admin page's attention items, each folded to its first few rows until it is opened (apinrdw/kumora#828);
- the versions of a month in the KSEI months wall's panel (apinrdw/kumora#836).

The ownership bar draws a segment for each of its first 100 holders and one for the rest, and so does Investor Harbor's Control bar for its holders at 5% or more (`lib/investor-harbor-control.ts`, apinrdw/kumora#1053). A real stock's day stays under the bound unless it has well over a hundred earlier holders, which no stock's parsed days were checked for: at most 20 holders can be above 5%, and the busiest stock has 38 securities accounts (DNET, 25 Nov 2026). A real month has at most 28 rows. Investor Tides' table does pass it on a real day.

`tests/server/holdings/stock-page-heap.test.ts` holds the stock page's read and the render of its Daily holders and Major holders panels together to one heap, as ADR 0133 says.

Sites:

- `apps/dashboard/src/components/admin/archive/attention.tsx`
- `apps/dashboard/src/components/admin/ksei/month-panel.tsx`
- `apps/dashboard/src/components/admin/archive/day-log.tsx`
- `apps/dashboard/src/components/k/bounded-rows.tsx`
- `apps/dashboard/src/components/stocks/insider-tab.tsx`
- `apps/dashboard/src/components/k/data-table.tsx`
- `apps/dashboard/src/components/admin/disclosures/day-detail.tsx`
- `apps/dashboard/src/components/admin/disclosures/needs-attention.tsx`
- `apps/dashboard/src/components/admin/disclosures/run-log.tsx`
- `apps/dashboard/src/components/investor-harbor/securities-account-lines.tsx`
- `apps/dashboard/src/components/investor-harbor/holder-moves.tsx`
- `apps/dashboard/src/components/investor-harbor/holder-rows.tsx`
- `apps/dashboard/src/components/investor-harbor/owners.tsx`
- `apps/dashboard/src/components/investor-harbor/reported.tsx`
- `apps/dashboard/src/components/investor-harbor/side-panel.tsx`
- `apps/dashboard/src/components/investor-harbor/undrawn-rows.tsx`
- `apps/dashboard/src/components/investor-tides/investor-tides.tsx`
- `apps/dashboard/src/components/stocks/daily-holders.tsx`
- `apps/dashboard/src/components/stocks/every-month.tsx`
- `apps/dashboard/src/components/stocks/major-holders.tsx`
- `apps/dashboard/src/lib/investor-harbor-control.ts`

Source: apinrdw/kumora#673
