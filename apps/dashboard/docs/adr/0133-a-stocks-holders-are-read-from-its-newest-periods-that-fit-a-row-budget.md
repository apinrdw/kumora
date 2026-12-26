# A stock's holders are read from its newest periods that fit a row budget

A stock's panel follows its holders across periods: Daily holders across above-5% days, Major holders across above-1% months. Each needs the selected period and the one before for its moves, the 20 up to it for each holder's Trend, and every earlier period for the earlier holders and for a holder's identity, which comes from every period read before it (ADR 0129). Reading every period grows with every parsed one, and one period of a stock can hold up to the parse's cap of rows (ADR 0045): 8,000 a day, each a securities account in a block of its own, or 15,000 a month. So the read and the loader data it sends had no bound.

Every reader of a kind's periods now takes them from one definition, the windows in `server/holdings/holders-window.ts`: the stock's newest parsed periods up to a given one whose rows fit a budget. A period costs its own row plus its holders' rows: a day's blocks and securities accounts, a month's holdings. A kind read alone has a budget of two periods at the cap, 32,002 rows of days and 30,002 of months, so a period and the one before always fit and its moves are always right. On real data it holds far more. The busiest stock on 25 Nov 2026 (DNET) has at most 38 securities accounts a day, so about three years of days fit. A stock has at most 28 rows a month (Sep 2026), so every month fits. The months read are also at most 240, 20 years of them (`periods`): Major holders renders a column for each month read (once a tab and an Every month column), and the row budget alone holds 15,001 months of one holder, whose render took over 88 MiB of heap.

- Investor Tides' derivation (ADR 0134) reads one kind, each moving stock up to the period it derives, within the kind's budget (`readFrom`).
- Investor Harbor (apinrdw/kumora#733) reads the as-of day and the month its 1% band takes of every stock in view: the focus stock and each stock its holders hold, each stock a focus holder holds (apinrdw/kumora#738), each with the stocks whose register report as of the day names the focus holder or a focus stock's owners (apinrdw/kumora#852), or each stock with an account of the day at a focus custodian (apinrdw/kumora#739), found through the index of accounts by custodian and date after one read of the day's custodian names, at most the day's accounts. A focus has no cap, so a nominee holding every stock reads one whole day and one whole month, each within its report's parse cap (ADR 0045), and no window is needed. Its moves come from the stored lines of Investor Tides (ADR 0134), those periods' lines of the identities listed in the stocks in view, at most their holders, and for a key of several blocks from its blocks and accounts of the day and the day before (ADR 0143), the day before's read whole for the stocks in view, a day's rows; a crossing down out of 5% from the above-5% lines between the month and the day of the identities first listed under a month holder's key, grouped in the query to each such key's newest leaving, so at most the month's rows however many identities left under one key (apinrdw/kumora#741's sixth review: grouped by identity, twenty month holders whose keys each left 4,000 times returned 80,000 rows); and the focus's Off list from each of its identities' newest New or Off-list line up to them, one row per identity (apinrdw/kumora#736). Those grow with every period parsed: a stock whose holders churn for years has a leaving for each, and 80,000 of them retained about 119 MiB (apinrdw/kumora#741's review). So no statement of a focus's Off list returns more rows than one day's accounts at the cap (8,000): it keeps its newest holders that fit and a one-row statement says whether older ones were left out, which the side panel then says. It cuts only between whole groups of the rows a holder is summed from (ADR 0143), never through one: a stock or holder focus keeps whole stock, report and period groups of leavings, newest first, while their leavings fit, since a line stores no key, only a name whose key the read works out, and a period's group holds each of its keys whole. A custodian focus's Off list has no stored lines to read, since Investor Tides stores no custodian: it reads every earlier day's accounts at the custodian's spellings of the as-of day through the same index, grouped in the query to one row per holding by its last day there, leaving out a holding through it on the as-of day. To sum each holding's key on that day (ADR 0143) it reads that day's blocks of the holding and those listing the same shares, which a repeat must, with their accounts, so its groups are stock-days: it keeps whole stock-days, newest first, while their blocks fit 8,000 and their accounts 8,000 (apinrdw/kumora#741's fourth review: thirty holdings on thirty days, each day's 8,000 blocks listing the same shares, returned 240,000 blocks and as many accounts). The first stock-day that would pass the budget ends the list: it and every older stock-day are left out whole, their holdings with them, so a newest stock-day over the budget alone leaves the Off list empty, and the Off list says so. The rows the Off list scans grow with the periods parsed, the rows it returns do not. `tests/server/holdings/investor-harbor-heap.test.ts` holds a hub at both caps: a holder of every stock retained 32.3 MiB of read and view model on 27 Nov 2026, its custodian links and its side panel's hop beyond with it, and 19.8 MiB holding every block of the day and the day before, a custodian of every account of the day 14.0 MiB (15.3 on 3 Dec 2026, with its stocks' closes), one that held every account the day before 9.0 MiB with its 7,999 Off list holdings, and a stock with 80,000 stored leavings 7.9 MiB with the 7,950 of its newest whole days that fit, under a bound of 40. A hub that every stock's register report names too (apinrdw/kumora#852) retained 36.4 MiB on 1 Dec 2026, when the hub alone did 36.6.

  Unbounded rows were found in three review rounds of apinrdw/kumora#741 (the Off list, the custodian Off list, the crossings), each in a statement whose bound was argued and not checked. So every statement of Investor Harbor's reads states the most rows it returns (`Budgeted` in `server/holdings/investor-harbor-schema.ts`), a budget in the parse caps (ADR 0045) that no number of periods parsed raises, reduced in the query, never decoded and then summed, and the heap test fails a statement with no budget or over it in every world it builds: the hub at both caps, a hub holding every block of the day and the day before, a custodian that left a holding on each of thirty such days, a stock with 80,000 stored leavings, twenty month holders whose keys each left the above-5% list 4,000 times, more parsed days than a day's rows, and a built day of more candles than a day's rows. The rows the Worker decodes are at most the budgets' sum. Each statement's `rows` is the code's own figure, named by these constants of `investor-harbor-schema.ts` and its neighbours, so the table below names them and states no number: `DAY_ROWS` is an above-5% day's rows at the parse's cap (its blocks, or its accounts; `MAX_ROWS`), `MONTH_ROWS` an above-1% month's (`MAX_HOLDING_ROWS`), `OFF_LIST_ROWS` (`investor-harbor-off-list.ts`) is `DAY_ROWS`, `REPORTED_ROWS` (`investor-harbor-reported.ts`) is two register reports' rows at the cap, and `MOST_HELD` (`investor-harbor.ts`) the landing view's stocks.

  | Statement                                                                                                          | Rows at most                     | Why                                                                                |
  | ------------------------------------------------------------------------------------------------------------------ | -------------------------------- | ---------------------------------------------------------------------------------- |
  | The day and month drawn as of (the map's read and a custodian's spellings)                                         | 1                                | One row.                                                                           |
  | The landing view's stocks most held                                                                                | `MOST_HELD`                      | `LIMIT`.                                                                           |
  | The landing view's Day's holder moves: the day's and the day before's blocks and accounts of the stocks that moved | `DAY_ROWS` each                  | One day each, summed by key as a stock focus's map sums them (ADR 0143).           |
  | The landing view's Day's holder moves: the day's stored lines, and its leavings                                    | `DAY_ROWS` each                  | A line per identity listed that day, and per one listed the day before (ADR 0134). |
  | A custodian focus's spellings of the day                                                                           | `DAY_ROWS`                       | The day's distinct custodian names, at most its accounts.                          |
  | The day's blocks of the stocks in view                                                                             | `DAY_ROWS`                       | One day.                                                                           |
  | The day's securities accounts of the stocks in view                                                                | `DAY_ROWS`                       | One day.                                                                           |
  | The month's ≥1% rows of the stocks in view                                                                         | `MONTH_ROWS`                     | One month.                                                                         |
  | The stored moves of the day and the month                                                                          | `DAY_ROWS + MONTH_ROWS`          | Only the identities listed in the period, at most a line each (ADR 0134).          |
  | The crossings Down out of 5%                                                                                       | `MONTH_ROWS`                     | One row per month holder's stock and key.                                          |
  | The day before's blocks of the stocks in view, their securities accounts                                           | `DAY_ROWS` each                  | One day (ADR 0143).                                                                |
  | The stocks in view first listed on the day                                                                         | `DAY_ROWS`                       | Each has a block of the day.                                                       |
  | A stock or holder focus's Off list: whether cut, its leavings                                                      | 1, `OFF_LIST_ROWS`               | Whole stock, report and period groups, `LIMIT`.                                    |
  | A custodian focus's Off list: whether cut, its holdings, their blocks, their accounts                              | 1, `OFF_LIST_ROWS` each          | Whole stock-days, `LIMIT`.                                                         |
  | A stock focus's register report, its rows that name one person                                                     | 1, `OWNER_ROWS`                  | One report, its table at the parse's cap (`MAX_OWNER_ROWS`), `LIMIT`.              |
  | A stock or holder focus's rows of the stocks that report its owners or it                                          | `REPORTED_ROWS`                  | Each stock's one report as of the day, `LIMIT`, cut at its last whole stock.       |
  | Whether a holder focus within a stock is its holder                                                                | 1                                | One row.                                                                           |
  | A stock focus's register report's other rows, its newest unread report                                             | `OWNER_ROWS`, 1                  | The same report's table, `LIMIT`; `LIMIT 1`.                                       |
  | The closes of the as-of day                                                                                        | `DAY_ROWS`                       | One built day's candles, by the day index, `LIMIT`: no parse caps a day's candles. |
  | The search's stocks                                                                                                | `DAY_ROWS + MONTH_ROWS`          | Grouped, at most one per row of the day and the month.                             |
  | The search's day and month, its day's blocks and accounts, its month's ≥1% rows                                    | 1, `DAY_ROWS` each, `MONTH_ROWS` | One day and one month: its holders are the keys the map links (ADR 0143).          |
  | The search's ultimate beneficial owners                                                                            | `MONTH_ROWS`                     | One report a stock, a row a person, `LIMIT`.                                       |

  The closes (apinrdw/kumora#790) are of another database, the broker totals', so their read is not in the map's batch: it follows it, once the day is known, and its failure leaves the map with no values.

  The stored moves' bound rests on Investor Tides' derivation, a line per identity of a period, not on a `LIMIT`; the heap test checks it on the worlds it builds.

- The stock page reads both kinds of one stock up to their newest parsed periods, within one budget they share (`pageReadFrom`): 36,002 rows, two days at the cap and 4,000 rows beside them. The months are read first, as alone, and the days fit what the months leave, at most their own budget. A real stock's months are few rows, 11 years of them in the 4,000, so its days keep their whole budget. A panel's picker, Trend and earlier holders cover only the periods read. Past the budget the oldest periods drop out of all three, and a URL naming such a period opens the newest.

A period's lines and its panel then read the same periods, so a holder has one identity and one Trend in both. That holds while the stock's periods up to the newest fit the page's budget. Past it the panel starts at a later period than the derivation did, and a holder back from before the panel's first period can show a shorter Trend there. A stock with over 4,000 rows of months beside two days at the cap shows fewer days than Investor Tides derived from, down to none at both caps. The two budgets apart let one stock's page read 62,004 rows, which took 144 MiB of heap, more than a Worker has (apinrdw/kumora#673's review). No real stock comes near either cap: at most 20 holders can be above 5% and 100 above 1%.

Insider net buying (ADR 0199) reads a stock's ownership changes the same way: its newest whose rows, with their holders' and transactions', fit 20,000 (`NET_BUYING_ROWS` in `server/ownership-changes/net-buying.ts`), and 1,000 characters of each purpose. The busiest stock had about 3,500 rows in a year (CYBR, 26 Dec 2026). `tests/server/ownership-changes/net-buying-heap.test.ts` holds the read at that budget to a 96 MiB heap.

The Insider tab's KSEI moves (apinrdw/kumora#1171) are read beside it: the stock's newest 5,000 lines of `above_5_move` (`KSEI_LINES` in `server/ownership-changes/ksei-moves.ts`), then the reports of those lines' holders alone, the newest whose rows, with their transactions', fit 10,000 (`FILED_ROWS`). In the seven months to 26 Dec 2026 one stock had at most 205 moves nobody filed (BSML), and at most 2,500 filed transactions (CYBR). `tests/server/ownership-changes/insider-tab-heap.test.ts` holds the tab's whole read, insider net buying's at its budget included, to a 96 MiB heap.

What a panel's server render holds of its rows has one bound too. A list of stored rows is rendered through `BoundedRows` (`components/k/bounded-rows.tsx`): the server renders the list's first 200 rows, and the browser renders every row once the page hydrates. So the server render holds 200 rows of a list, whatever its length. Rendered whole, a day at the cap (8,000 holders of a securities account each) took more than a Worker's 128 MiB in React's server render alone (apinrdw/kumora#673's review). The browser has no such limit, and the owner chose on 2026-11-25 that it renders the rest with no button to click, so a real day isn't cut: Investor Tides has over 263 lines on every real day. Through it go:

- Daily holders' table, as one list: each holder, a listed one's securities accounts under it, then the earlier holders under their heading;
- Major holders' table, whose month columns were once its Every month grid. Its server render holds as many rows as fit 6,000 month cells, so fewer for more months (100 rows of 60 months), and works out a row's cells when it renders the row (`cellsOf` in `lib/every-month.ts`): every row's cells at once are holders times months, which no row budget bounds;
- Investor Tides' table and its Entered or left list (ADR 0134);
- Investor Harbor's holder rows, and the securities accounts under them, which share one bound across the rows (apinrdw/kumora#1053), its holder moves, ultimate beneficial owners, the stocks that report them, Off list, a custodian focus's other custodians and its book (apinrdw/kumora#733), and its start page's Day's holder moves (apinrdw/kumora#893). A selected node's details list its other holdings or other holders plainly: no node is selected until the page has hydrated, so the server never renders them;
- every `KDataTable` (`components/k/data-table.tsx`), whose rows are often a read's;
- the Disclosures page's run log, its days sharing one bound (apinrdw/kumora#857), its attention items (apinrdw/kumora#861) and the waiting and the unavailable attachments of a day's detail (apinrdw/kumora#855);
- an admin page's day log, its days sharing one bound (apinrdw/kumora#829);
- the lists of an admin page's attention items, each folded to its first few rows until it is opened (apinrdw/kumora#828);
- the versions of a month in the KSEI months wall's panel (apinrdw/kumora#836).

The ownership bar draws a segment for each of its first 100 holders and one for the rest, and so does Investor Harbor's Control bar for its holders at 5% or more (`lib/investor-harbor-control.ts`, apinrdw/kumora#1053). A real stock's day stays under the bound unless it has well over a hundred earlier holders, which no stock's parsed days were checked for: at most 20 holders can be above 5%, and the busiest stock has 38 securities accounts (DNET, 25 Nov 2026). A real month has at most 28 rows. Investor Tides' table does pass it on a real day.

The view model keeps what grows with the periods' holders, not with periods times holders: `holderMoves` (`lib/holder-identity.ts`) holds each period's own holders, and `earlierHolders` works out the earlier holders of the one period shown. `tests/server/holdings/stock-page-heap.test.ts` holds the bounds:

- The read of two days at the cap's longest texts retains under 32 MiB (21 MiB measured on 25 Nov 2026), and of two months under 48 MiB (31.6 MiB).
- The read of both kinds and the render of both panels fit a worker whose heap stops at 96 MiB (`stock-page-worker.tsx`), about 30 MiB of it the worker's own, React with it. Every case fit 88 MiB on 25 Nov 2026 and the tightest not always 84; a worker thread's limit isn't exact, so the bound leaves room. The cases:
  - the page's budget: at both caps, with two months at the cap and the days that fit beside them, and with two days at the cap and 4,000 rows of months. A month's rows are let go as its holders are made of them (`drained` in `server/holdings/stock-page.ts`): held whole beside the holders, the read alone of the second fit 112 MiB, not 104;
  - Daily holders' three extremes: 450 days of 19 new holders each, whose read and view model took 181 MiB while each day kept its own list of earlier holders; 10,667 days of one new holder each; and two days at the cap with every holder new;
  - Major holders' two: 240 months of 124 new holders each, the most rows of the most months, and a stock with more months than 240.

Undoing this means another bound on the read, such as reading by the selected period, which reloads the whole stock page on each period picked. It also means a second definition of the periods the derivation reads. With its own, the last 21 periods, Investor Tides gave a holder renamed before them and back within them a Trend its panel didn't show (apinrdw/kumora#673's review).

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
- `apps/dashboard/src/lib/every-month.ts`
- `apps/dashboard/src/components/stocks/daily-holders.tsx`
- `apps/dashboard/src/components/stocks/every-month.tsx`
- `apps/dashboard/src/components/stocks/major-holders.tsx`
- `apps/dashboard/src/lib/investor-harbor-control.ts`
- `apps/dashboard/src/server/holdings/investor-harbor.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-closes.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-custodians.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-off-list.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-owners.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-person.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-reported.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-schema.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-search-list.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-stocks.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-undrawn.ts`
- `apps/dashboard/src/server/holdings/holders-window.ts`
- `apps/dashboard/src/server/holdings/stock-page.ts`
- `apps/dashboard/src/server/ownership-changes/ksei-moves.ts`
- `apps/dashboard/src/server/ownership-changes/net-buying.ts`
- `apps/dashboard/tests/server/ownership-changes/insider-tab-heap.test.ts`
- `apps/dashboard/tests/server/ownership-changes/net-buying-heap.test.ts`
- `apps/dashboard/tests/server/holdings/investor-harbor-heap.test.ts`
- `apps/dashboard/tests/server/holdings/stock-page-heap.test.ts`

Source: apinrdw/kumora#673
