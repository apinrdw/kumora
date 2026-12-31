# Holder moves are derived at parse time

The Investor Tides page lists every holder that moved in one period across the market, with its 20-period Trend, and a rail of the last 10 periods' counts: above-5% holders on a trading day (Daily), or ≥1% holders in a report month (Monthly). Reading it on demand meant loading every moving stock's 21 periods at once. Real days already read 46,000 to 59,000 account rows (20 Nov and 12 Oct 2026, from 263 to 343 moving stocks), over 100 MiB of a Worker's 128 MiB, and 586 MiB at the parse's caps. A real month has 7,150 rows across 960 stocks (Sep 2026), so 21 months of moving stocks read up to about 150,000 rows, and 315,000 at the above-1% parse's caps.

Each kind's parse run now derives its periods' moves after its parse steps, in one `derive:<date>` step per period, and stores them as lines: the above-5% parse run in `above_5_move` (`holdings-migrations/0011_above_5_move.sql`), the above-1% parse run in `above_1_move` (`0012_above_1_move.sql`), with the same columns. The page reads one period's lines and one count per rail period and move. A Monthly period is one above-1% report, by its data date. A calendar month that holds two reports shows its newest: on Investor Tides the newest report of the month, and on a stock's Major holders the newest that holds the stock (`monthReports` in `lib/major-holders.ts`), which is the one tab the month has there. The two agree wherever Investor Tides links: a stock with a line in a report is in it, so its month opens that report. A stock in the month's older report only has no line in the newer one, and its panel shows the older, where opening the empty newer one sent the month's tab to another month (apinrdw/kumora#673's review). Investor Tides leaves the older report out of its periods and its rail, since a month is selected by its `YYYY-MM` and opens the newest. A period's lines come from the stock's own panel view model, run over the stock's periods as the panel reads them up to that period (`server/holdings/holders-window.ts`, ADR 0133). So Investor Tides and the panel give a holder one identity and one Trend:

- a day's from Daily holders (`lib/daily-holders.ts`);
- a month's from Major holders (`lib/major-holders.ts`).

Each derived period records its basis: a digest of the derivation's version, of the version of every parsed period up to it, and of the splits whose new shares one of those periods is the first to count. A holder's identity comes from every period read before it (ADR 0129), and a stock's read reaches back as far as its budget fits, so a period depends on all of them. `derive-reconcile` picks every period whose basis differs. So a period newly parsed or parsed again re-derives itself and every period after it, as does the period that first counts a split when that split is applied, corrected or dismissed, and a parser version bump re-derives every period. A run that can't read the splits derives nothing: its step fails, and the stored lines stand. A period that fails to parse keeps its rows and its basis, so its lines stay.

Both kinds share one derivation (`server/holdings/derived-moves.ts`). Stocks are read in turns whose rows fit the kind's row budget and decoded one stock at a time. Each turn's lines are staged in the kind's `_pending` table, and one batch then swaps the period's staged lines in, so a reader or a failed attempt sees a period's lines whole. Through is stored as custodian names, and broker codes are still looked up on read (ADR 0132). A month's read leaves out the row labels a line doesn't store, since a read's rows set the heap.

`tests/server/holdings/investor-tides-heap.test.ts` checks the bounds at each parse's caps, in a worker whose heap stops at 80 MiB, about 25 MiB of it the worker's own:

- a day: 16,000 lines from 21 days of 8,000 rows; it fit 64 MiB, not 56, on 25 Nov 2026, and reads in under 32 MiB;
- a month: 30,000 lines from 21 months of 15,000 rows; it fit 72 MiB, not 64, on Node 26 and needed 80 on CI's Node 24, and reads in under 48 MiB (39.5 MiB measured).

The page renders its table and its Entered or left list through `BoundedRows` (ADR 0209): the server renders each list's first 200 lines, by stock code, and the browser every line once the page hydrates. The filters' counts, the headline and the search cover every line. A real day passes 200 lines, since each of its 263 to 343 moving stocks has at least one, so the server's table of a real day is cut until the page hydrates. Rendered whole, a period at the caps did not fit 96 MiB. The same test file holds the render's bound: a worker that holds a period's lines as the read gives them, 16,000 of a day or 30,000 of a month, and renders the page from them (`investor-tides-page-worker.tsx`) fits 96 MiB of heap, about 30 MiB of it the worker's own. A day fit 64 MiB and a month 88, not always 84, on 25 Nov 2026.

The cost is one more step per derived period in a run, twice the rows written for each line, and a derivation whose reads grow with the parsed periods: it reads each moving stock's every period that fits the budget, where its Trend alone read 21. Deriving 599 days of the PDFs and the xlsx reports (ADR 0202) in order took 370 s on a workstation with a local SQLite on 27 Dec 2026: 0.1 s for the 60th day and 0.6 to 1.8 s for one past the 300th. A run parses every day it has to before it derives any, so a backfill derives each once. By the days above, that is about 2,500 more securities account rows a derived day for each parsed day before it, read in turns of the budget's rows. Investor Harbor (apinrdw/kumora#733, #736) reads the same lines for its Off list holders and for the moves of its links whose key is one identity, a 5%-band key of one block on the day and at most one on the day before and every 1%-band key, matched to its holders by the holder key of each line's name. A 5%-band key of several blocks on either day moves by its blocks summed on both days instead, the owner's call on 27 Nov 2026 (ADR 0143). The Insider tab (apinrdw/kumora#1171) lists the 5% lines, but Transfers and stock splits, as KSEI moves, matched by the same holder key to the ownership changes that account for them.

A stock split or the like is no holder move. KSEI's lists give share counts and never say that a stock split, so on the first list with the new shares every holder read as buying the whole split: RAJA's 1:5 on 20 Jul 2026 and PRDA's on 22 Dec 2026, and SPMA's 100:30 stock dividend on 30 Jul 2026. Two rules take it out:

- **A split or reverse split among the corporate actions** (apinrdw/kumora#1250). Where the newer of two compared lists is the first to count its new shares (`holdsNewShares`, ADR 0191), the older list's shares are counted as the new ones they became, and everything follows from those: the move, the share change, the securities accounts, a rename told by equal shares, a holder that left, and the Trend. So a holder that sold 2.5 million new shares across a 1:5 is Down by 2.5 million, not Up by the split. A ratio that isn't a whole number of new shares for an old one leaves fractions, which KSEI rounds in each securities account: a difference of at most one share an account, two for an above-1% row (its scripless and its scrip), is no trade.
- **Anything else that restates the shares**, told by the figures alone: a change of over 1% of a holder's shares that leaves its percentage as it was to two decimals leaves an above-5% holder unchanged (`isRestated` in `domain/holdings.ts`), since no trade does that at 5% or more. Investor Harbor judges a holder of several blocks by the same rule, on its blocks summed. A rights issue a holder takes up in full shows none.

A split whose share factor isn't known makes no share change at all. That is a held split, and one applied with the factor its closes showed in place of its ratio, since those prices are rounded to a tick. Between a list before it and one after it, the holder's percentage says what it did: Up or Down when it moved, unchanged when it didn't, New and Off list as ever. The line has no share change, its Trend cell is empty, an Up or Down names no brokers, and the stock has no tide. The Insider tab lists no such line, since a KSEI move states shares. The other choice, storing the raw difference until the split is settled, showed a purchase or a sale that nobody made. Settling the split changes the basis, so the next run replaces the lines.

Bonus shares and stock dividends stay as they are: they aren't corporate actions here (ADR 0191), so only the second rule covers them. A holder that also traded that day, so that its percentage moved, shows the whole jump, and so does the share change of every above-1% holder of the stock that month, whose move goes by its percentage. So does a split still waiting for its exchange closes, until it is applied or held.

Undoing this means reading moves on demand again, which needs another bound on the read, such as computing the rail's counts at parse time and reading fewer trend periods.

Sites:

- `apps/dashboard/src/domain/holdings.ts`
- `apps/dashboard/src/server/holdings/derived-moves.ts`
- `apps/dashboard/src/server/holdings/above-5-moves.ts`
- `apps/dashboard/src/server/holdings/above-1-moves.ts`
- `apps/dashboard/src/server/holdings/investor-tides.ts`
- `apps/dashboard/src/server/holdings/investor-harbor.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-moves.ts`
- `apps/dashboard/src/server/ownership-changes/ksei-moves.ts`
- `apps/dashboard/src/lib/major-holders.ts`
- `apps/dashboard/src/server/shareholding/above-5-parse.ts`
- `apps/dashboard/src/server/shareholding/above-1-parse.ts`
- `apps/dashboard/tests/server/holdings/investor-tides-heap.test.ts`
- `apps/dashboard/tests/server/holdings/split-moves.test.ts`

Source: apinrdw/kumora#673, apinrdw/kumora#1250
