# Dashboard

The market terminal for the Indonesian stock exchange. Today it has the shell, sign-in and accounts, Market Ocean, Market Summary, the stock pages, Investor Tides and Investor Harbor, `/account` and the admin pages.

## Language

### Prices and flow

**Change**:
How far a figure moved from an earlier value of itself: a price from the previous close, IHSG from yesterday, a stake or a holding's lots from the month or day before, and the Tide and each holder's part of it, an investor type's share from the month before. A change in a percentage is itself written in %.
_Avoid_: Delta (that is aggressor lots), pp, pts, percentage points

**Balance**:
One side minus the other at one time, never against an earlier value: a broker's net, Delta and cumulative delta, Buy/Sell delta %, Imbalance. Its sign names the heavier side, not a move.
_Avoid_: Change, move

**Candle**:
The open, high, low, close, and volume of one period.
_Avoid_: Bar

**Stock code**:
The IDX ticker that names one listed instrument, such as `BBCA`.
_Avoid_: Symbol, ticker

**Watchlist**:
The stock codes and indices a user chooses to keep an eye on, each with its day state. Each browser keeps its own.
_Avoid_: Favourites, portfolio

**Pinned code**:
A watchlist code the user keeps at the front of Market Ocean's watchlist: pinned codes come first, then the rest, each group in code order. A code stops being pinned when it leaves the watchlist. Each browser keeps its own.
_Avoid_: Favourite, starred code

**Watchlist filter**:
Text typed above Market Ocean's watchlist that narrows its watched books to the codes whose stock code or company name contains it, ignoring case, pinned codes too, and says how many of the watchlist it shows. It narrows only what is shown: the watchlist, its pins and Watchlist sweeps keep every code. Adding a code clears it, and a reload forgets it.
_Avoid_: Watchlist search (search adds codes), code picker (picks a code to add or select)

**Big trade**:
A running trade worth at least Rp1 B (one billion rupiah). A sweep worth that much is marked big too, with ◆ and a tint, in the sweep log, the All codes tab and Watchlist sweeps, and each header counts the big rows it shows.
_Avoid_: Whale trade

**Frequency**:
A count: of the running trades a stock code has had in the day so far, or of the resting orders at one order book price level. A column header shortens it to "Freq"; the broker figure called Freq is named in full wherever the two could be confused.
_Avoid_: Trade count, ticks, orders (for the count at a price level)

**Running trade**:
One executed trade on the exchange's tape: its time, stock code, price and lots, and the buyer and seller brokers when the feed carries them. The running trades of every stock code together make the tape.
_Avoid_: Done trade, tick

**Broker code**:
The exchange's code for the member firm on one side of a running trade, such as `YP`. Each running trade has a buyer broker code and a seller broker code.
_Avoid_: Broker ID, broker name

**Investor type**:
Whether the investor behind one side of a running trade is domestic or foreign. Each running trade has a buyer investor type and a seller investor type. It describes the investor, not the broker: a foreign broker can trade for a domestic investor.
_Avoid_: Foreign flag, broker type

**Cross-check**:
A second broker site's copy of a trading day's broker codes and investor types, compared trade by trade with the copy the terminal keeps. It reports where the two differ and never changes the kept copy.
_Avoid_: Verification, reconciliation

**History walk**:
Fetching the running trades and broker codes of trading days from before the terminal started keeping them, oldest day first. The broker site serves a rolling window of past days, its oldest day dropping off as each new one is added, so the walk starts at the oldest day still served and moves toward the days already recorded. Each day it fetches becomes a recorded day.
_Avoid_: Backfill (that is filling gaps in the live tape)

**Trade fields**:
A running trade's time, stock code, price, lots, board and aggressor side: what the tape holds for it. The walks that fetch a day's broker codes after the close send each trade's fields with its codes, or its codes alone when its row's fields aren't valid.
_Avoid_: Trade details, trade row

**Held trade**:
A trade of a trading day that has its broker codes and its trade fields. The fields come from the day's tape, or, for a trade the tape lacks, from a walk after the close; a trade the tape holds always uses the tape's fields, and for one it lacks, the first walk's fields are kept. On a day the relay recorded, fields from a walk never join the tape or anything Market Ocean shows, a board correction aside; a day whose tape source is the walks takes their fields as its tape until it is sealed, and once buildable becomes a recorded day. Once a day is sealed, whatever its tape source, a walk's fields of a trade its tape lacks hold that trade without joining the tape, as on a day the relay recorded.
_Avoid_: Covered trade (covered counts the cross-check's agreements)

**Tape source**:
Where a trading day's tape comes from, set once and never changed: the relay, when its first trade of the day arrives before 17:00 WIB, or the walks, when a walk sends trade fields for a day the relay sent no trade of. Until either happens it is unknown, and a day whose tape source is unknown is never sealed. The walks fill a day's tape only until it is sealed. A sealed day's tape changes only by a **board correction**.
_Avoid_: Tape mode, feed (a feed is one broker site's stream)

**Board correction**:
Taking the board of a sealed day's trade that only Ajaib supplied from Stockbit's walk: Ajaib names no board, so the day had to assume one. `apps/dashboard/src/server/market-live/board-corrections.ts` decides it.
_Avoid_: Cross-check (that compares broker codes and changes nothing), reclassification

**Complete** (a day's broker codes):
Every trade 1..N of the day, N its highest trade number, is a held trade. A day that isn't complete lists its missing trades, tape holes with codes but no walk's fields among them, and the walks fetch those again.
_Avoid_: Done, finished

**Buildable** (a day's broker codes):
N, the day's highest trade number, is known, and at most the **missing allowance**, 1 in 1,000 of its trades 1..N (0.1%), aren't held trades. A sealed buildable day builds its broker totals, and a day whose tape source is the walks seals once buildable. A few trade numbers neither broker site lists never stop a day; a half-walked day never passes for light trading.
_Avoid_: Complete (that allows no missing trade), near complete

**Codes complete**:
Every trade 1..N of the day has broker codes, whatever its fields. It is what Market Ocean's recorded day reads to show its sweeps' brokers, and a tape hole doesn't stop it.
_Avoid_: Complete (that also needs every trade's fields)

**Trade number**:
The exchange's number for a running trade: one sequence across the whole market, restarting each trading day. Every feed that reports the same trade gives it the same trade number.
_Avoid_: Trade ID, sequence

**Board**:
The exchange market a running trade happens on: regular, cash, or negotiated. Candles count only regular-board trades.
_Avoid_: Market type

**Boardless trade**:
A running trade whose feed didn't say which board it happened on. Ajaib's live trades are all boardless; `src/server/market-live/ajaib.ts` decides the board each is read as, until a copy from Stockbit names it.
_Avoid_: Unknown board, regular trade

**Settled trade**:
A running trade past the time in which a later copy of it from another feed may still change its side, time or board, so the candle it falls in counts it as it stands. The day store keeps settled trades' candles, and the map's bubbles answer holds only settled trades: every one that reached the trading-day Durable Object before the instant it names.
_Avoid_: Final trade, confirmed trade

**Indicative price**:
The price, and the volume with it, that an auction would match at if it closed now. Published only during pre-opening and pre-closing, and shown only while the auction of its time runs: pre-closing shows nothing until its own first frame, never the morning's price.
_Avoid_: IEP, projected price

**Auction match**:
The running trades a pre-opening or pre-closing auction produces when it closes: every stock code at its one matched price, all stamped with the same second. They carry no buy or sell side. After the close, once all of a code's match trades have stored broker codes, its Auction row in the sweep log shows its buyers and sellers. It is never split.
_Avoid_: Crossing, uncross, opening print

**Aggressor side**:
Which side of a running trade crossed the spread to make it: a buy aggressor took a resting offer, a sell aggressor hit a resting bid. Auction matches have none.
_Avoid_: HAKA/HAKI (on the page), trade direction

**Sweep**:
A stock code's running trades in one second that share an aggressor side, taken together: their lots, value, and first and last price. Another code's trades between them don't break it; this code trading on the other side does. Once every trade of the sweep has stored broker codes, it is also split by aggressor broker (the seller of a sell sweep, the buyer of a buy sweep), so each sweep has one aggressor broker; all of one broker's trades in it are one sweep, however interleaved with other brokers' trades.
_Avoid_: Group, burst

**Sweep ticks**:
How many IDX ticks (fraksi harga) a sweep walked from its first price to its last, each band at its own tick. A sweep row and the sweep tooltip write them after the price path, `1,150→1,140 (2 ticks)`; a sweep at one price has none.
_Avoid_: Price levels, spread

**Sweep alert**:
A standout sweep at 1%. Market Ocean plays its side's sound and, for a watchlist code, marks its row in Watchlist sweeps. Picking 5% or 10% in All codes or Watchlist sweeps never makes a sweep alert.

**Standout sweep**:
A sweep that reached its stock code's top-1%, 5% or 10% cutoff for its side, among at least 100 earlier sweeps of that side today, decided live. Its level is the smallest of the three it reached. Market Ocean's All codes pane lists the day's standout sweeps of every code at or under the picked level, newest first.
_Avoid_: Top sweep (top names the top-N filter), big sweep (big names a Big trade), market sweep (the cutoff is the code's own, never the market's)

**Watchlist sweeps**:
Market Ocean's pane of every sweep of the watchlist's stock codes, newest first, live and on recorded days: each row its time, code, side, lots at price and value, marked big when it is a Big trade, and live, its standout level when it has one. A code added to the watchlist brings its sweeps of the whole day. A Big only switch, remembered per browser, keeps the Big trades alone. Live, a standout level picker (All, 1%, 5% or 10%, All by default), remembered per browser apart from All codes' level, keeps the standout sweeps at or under the picked level that the page holds; with Big only on, a row must pass both. A recorded day hides the picker and shows every sweep. Clicking a row selects its code.
_Avoid_: All sweeps (All codes already names every code), watchlist tape

**Top-1% cutoff**:
The lots that a side's biggest 1% of sweeps so far reach. The top-5% and top-10% cutoffs are the same at 5% and 10%.

**Speaker toggle**:
The button in Market Ocean's top strip that turns Sweep alert sounds on for this browser. Off until turned on, and remembered per browser.
_Avoid_: Mute button, sound setting

**Playing tab**:
The one live Market Ocean tab in a browser that plays Sweep alert sounds and tells Book alerts: the one that holds the alert lock (`use-alert-owner.ts`). It is the one last brought to the front, or one alone; when it closes or crashes, the next in line for the lock. The others mark sweep alerts but stay silent, and a tab on a recorded day is never it.
_Avoid_: Role, leader, main tab

**Lead broker**:
The broker code with the most lots on a sweep's Other side, or on each side of an auction match, summed over its trades. The sweep log shows it with its investor type, and how many other brokers were on that side. A sweep's aggressor side has one broker, shown alone.
_Avoid_: Top broker (top names the top-N filter), main broker

**Whole sweep**:
A sweep every one of whose trades has stored broker codes. Only a whole sweep shows brokers, and a whole sweep is the one that splits by aggressor broker; a sweep missing any trade's codes shows none and stays unsplit, rather than read from part of it.
_Avoid_: Complete sweep (complete names the day's broker codes status), coded sweep

**Order number**:
The exchange's number for an order. Each running trade has two, its buy order's and its sell order's, known once the day has closed. One count serves every stock code and both sides, rising as orders arrive and starting again each day.

**Aggressor order**:
A running trade's order on its aggressor side: the later of its two orders, the one with the larger order number. One aggressor order's trades all fall in one second.

**Passive order**:
A running trade's order on its other side: the earlier of its two orders, the one with the smaller order number. The sweep tip names an order run's biggest passive order, by its lots summed over the run's trades.
_Avoid_: Passive side (the side is the Other side), resting order

**Order run**:
One aggressor broker's aggressor orders in a whole sweep, taken in order-number order, where each order's number is at most 3 above the previous one's. Another broker's orders between them don't break it.

**Piece**:
One of the sweeps a whole sweep splits into: one aggressor broker's trades of it, or, when every trade of the sweep has its order numbers, one order run's trades, with its own lots, value, first and last price, trade count and time, and its first trade's number as its id. A whole sweep with one aggressor broker is one piece; an auction match's entry also holds one piece, though it is no sweep. The sweep log's rows and the candle chart's bubbles show pieces in place of the whole sweeps they came from.
_Avoid_: Split sweep (in code), sub-sweep, part

**Other side**:
The side of a sweep opposite its aggressor side: the sellers a buy sweep took from, or the buyers a sell sweep hit. The sweep log shows its lead broker in the Seller column of a buy sweep's row and the Buyer column of a sell sweep's; the aggressor broker takes the other column.
_Avoid_: Passive side, counterparty

**Own lots**:
A sweep's lots as the broker filter counts them: its whole lots when the picked broker is its aggressor, or when no broker is picked. An auction match's own lots are the larger of what the picked broker bought or sold in it. Bubbles are sized, and the top-N filter cuts, by own lots.
_Avoid_: Broker lots, filtered lots

**Footprint**:
A candle's lots split by price and aggressor side: at each price it traded, the sell-aggressor lots and the buy-aggressor lots.
_Avoid_: Cluster chart, volume profile (that is the whole day by price)

**Charts**:
Market Ocean's footprint chart over its candle chart, for the selected stock code, the two plots the same height.
_Avoid_: Waves, Market Live Waves (the retired page)

**Footprint chart**:
Market Ocean's upper chart: the selected stock code's footprint for each minute, with its delta. It shows a short window of minutes that the candle chart shades.
_Avoid_: Chart 2

**Candle chart**:
Market Ocean's lower chart: the selected stock code's one-minute candles and volume, its sweeps drawn as bubbles over its book heatmap, and its day profiles in columns beside them (`src/lib/day-profiles.ts` says which show).
_Avoid_: Chart 1, bubble chart

**Delta**:
Buy-aggressor lots minus sell-aggressor lots, for one candle, one price in it, or one price over the trading day so far. Its running sum over the trading day is the cumulative delta.
_Avoid_: Net volume

**Day profiles**:
A stock code's trading day so far, added up by price: its volume profile (where it traded), its delta profile (who was the aggressor) and its TPO (how long). They cover the whole day, not one session and not the candles in view. `src/lib/day-profiles.ts` adds them up.
_Avoid_: Session profile, session volume profile, market profile

**Volume profile**:
The day profile of lots: every regular-board lot traded at each price, auction matches included (`src/lib/day-profiles.ts`).
_Avoid_: Footprint (that is one candle's), VPVR

**Delta profile**:
The day profile of Delta: each price's Delta over the trading day so far (`src/lib/day-profiles.ts`).
_Avoid_: Cumulative delta (that runs over time, not by price)

**TPO**:
How many periods of session 1 and session 2 a price traded in, one block for each. The viewer picks the period's length. `src/lib/day-profiles.ts` says which period a minute is in.
_Avoid_: Time profile, market profile, time at price

**POC**:
The price with the most lots: of one minute on the footprint chart (`src/lib/footprint.ts`), or of the trading day so far on the volume profile (`src/lib/day-profiles.ts`, which picks between equal ones).
_Avoid_: Point of control (on the page), busiest price

**Value area**:
The run of prices around the day's POC that holds 70% of the volume profile's lots. `src/lib/day-profiles.ts` says how it grows.
_Avoid_: Fair value, value zone

**Book heatmap**:
The order book's resting lots at each price over the trading day, drawn as a shaded band behind the price. A day keeps one only for the codes whose order book it recorded; any other code's is shown as not recorded.
_Avoid_: Liquidity map, depth chart

**Day state**:
A stock code's or index's figures for the trading day so far: last price, previous close, change, open, high, low, volume, value and frequency. The previous close and the change are absent until a frame of the code carries a previous close, which an index's never do; a price seen today never stands in for it.
_Avoid_: Quote, summary

**Order book**:
The resting buy orders (bid) and sell orders (offer) for one stock code, as price levels with their lots and number of orders. Live viewers see every code's. A day records a code's order book only from the first time a viewer selects or watches it that day to the close, and only for a code the day's code list names (before the list arrives, up to a fixed cap of codes); a day recorded before that change recorded every code's.
_Avoid_: Depth, market depth

**Order queue**:
The single orders behind one price level of a stock code's order book, in the order the exchange will fill them, first in line on top. Each order has its entry time, side, status (open, partially matched, matched, withdrawn or amended), its lots and the lots still open, its queue lot, its board and its order number, and after the close its broker. It is a snapshot as of when it was fetched, never a live view, and comes from Stockbit only. Opened by clicking a price or a lot in the order book ladder, on the level's side, its orders still in line (open and partially matched) and the Regular board. Until its seal a day records the Order queues viewers fetch, up to 20 snapshots a price level (its first fetches and its latest) of up to 10 pages each. So a recorded day shows a level's latest recorded snapshot at or before the replay time, with its age, or "Not recorded" when it has none.
_Avoid_: Antrian, queue tracker, level ledger (that never tells one order from another)

**Queue lot**:
The open lots queued ahead of one order in its own queue, its side on its board, counting the open and partly matched orders before it at the price: what has to trade or be withdrawn before that order can fill. An Order queue holds a queue for each side and board, and the first order in each queue has none.
_Avoid_: Position, lots ahead

**Watched book**:
A watchlist code's best five order book price levels a side, each with its lots and frequency, and the code's Day state, VWAP, Net flow and Relative volume: what Market Ocean's watchlist shows of each code. Live only; a recorded day has none.
_Avoid_: Mini book, book card, depth

**Book reading**:
A figure the Sonar measures from one stock code's order book, over the best five levels of each side: imbalance, lots per order and heavy side. Readings are measured only in sessions 1 and 2; in any other market phase they keep their last values, marked as paused. They describe liquidity and pressure, never which way the price will go.
_Avoid_: Signal, indicator

**Sonar**:
Market Ocean's pane of book readings, a tab of its Market group: the scanner over its event feed, which narrower than 2560 px is the group's Events tab instead. The feed lists the scanner's codes wherever it shows. Live only.
_Avoid_: Order Book Sonar (the retired page), radar

**Scanner**:
The Sonar's live ranked list of stock codes with their book readings: every code above the value floor except Special Monitoring Board codes and codes priced Rp1–10.
_Avoid_: Screener, radar

**Value floor**:
The least value traded, today or on the previous trading day, whichever is larger, for a stock code to join the scanner. Each browser sets its own.
_Avoid_: Liquidity filter, minimum volume

**Imbalance**:
Bid lots minus offer lots, over their sum, across the best five levels of each side: from −100% (offers only) to +100% (bids only).
_Avoid_: Bid share (that is the whole book's bids over its total), pressure

**Lots per order**:
A level's lots over its frequency; for a side, its best five levels' lots over their orders. The order book ladder and each watched book show each level's in whole lots, under a column header shortened to "Lot/Ord"; a ladder too narrow for it tells it in its Freq cells' tooltips.
_Avoid_: Order size (that is the user's fill estimate amount), average lot

**Heavy side**:
A book reading of a book at least 50% lopsided: big orders when its heavy side's lots per order is at least 1.5× the other side's, small orders when it is no more than the other's; none in between, when either side is empty, or at a limit. It says how the heavy side's lots are held, never who holds them.
_Avoid_: Order size (that is the fill estimate's amount), whale, bandar, retail, block order

**Fill estimate**:
What filling the user's order size against the book would take right now: a buy walks the offers and a sell the bids, giving the levels consumed, the last price reached, the average fill price and the slippage from the best price. Only the levels the book carries count, so a size beyond them says so.
_Avoid_: Slippage (that is one of its figures), market impact

**Level ledger**:
For one price on one side of a stock code's order book, between two consecutive frames of that side: the lots it showed before and after, and the lots running trades took from it, whose aggressor side hit that side at that price. What it shows then is the change the trades don't explain: a lower bound on the lots added, or on the lots cancelled. It never tells one order from another.
_Avoid_: Queue tracker, order flow (that is the tape)

**Book event**:
Something the level ledger shows a price level doing within a rolling 30 seconds: absorbed, eaten, reloaded, or a wall appearing, pulled or moved. Only in sessions 1 and 2, and only for a side with at least two frames in those 30 seconds; a code with fewer is too quiet to read.
_Avoid_: Signal, alert (an alert is how a book event reaches the user)

**Absorbed**:
A price in a side's best three levels took several times the lots it showed in trades within the window, and still stands with no trade beyond it.
_Avoid_: Defended, iceberg, absorption

**Eaten**:
A best-three level or a wall left the book within the window, and trades explain most of what it lost.
_Avoid_: Filled, cleared

**Reloaded**:
The best level traded more lots than it showed while it stayed best, or was hit down and refilled at the same price. Single when at most one new order refilled it, crowd when several did.
_Avoid_: Iceberg, hidden order (IDX offers no such order type that the terminal knows of)

**Wall**:
A level, among the ones the book carries, holding several times the median lots of its side's levels, and at least a rupiah floor. Concentrated when one to three orders hold it, a crowd otherwise. A wall can appear, be pulled (lose at least half its lots in view, with neither trades nor price crossing it explaining the loss), or move (lots and orders leave one price and about as many lots, with the same change in orders, arrive at another price on the same side, one that was in view the frame before, within about two frames).
_Avoid_: Spoof, fake order (the book cannot show intent)

**Order flow event**:
Something running trades and candles show a stock code doing at a one-minute close: Exhaustion, Delta divergence or a Failed break. It describes what aggressors and price did, never what comes next.
_Avoid_: Signal, book event (that is the level ledger's)

**Exhaustion**:
A push of one aggressor side that set the day's high (buy aggressors) or low (sell aggressors), followed by a minute in which that side's lots fell to a fraction of the push's busiest minute and price neither set a new extreme nor moved as far. It says what the aggressors did, never what price will do next.
_Avoid_: Fade, top, bottom, reversal

**Delta divergence**:
A new day's high whose cumulative delta is lower than at the day's previous high, or a new day's low whose cumulative delta is higher than at the previous low, with price having pulled back between the two. It says price and delta disagreed, never what price will do next.
_Avoid_: Weakening, bearish/bullish divergence

**Failed break**:
Trades went past the day's established high or low with real aggressor value, and within a few minutes a minute closed back inside it. It says the level didn't hold, never whose orders were triggered or what price will do next.
_Avoid_: Stop run, stop hunt, false break, fakeout

**Market event**:
A book event or an order flow event. The scanner's Events feed, its Last event chips and the Book readout's Events list show both as one kind of row, by time.
_Avoid_: Signal, event family

**Alert rule**:
Which market events and heavy side changes a browser wants to be told of: one or more kinds (book event kinds, order flow event kinds, a heavy side becoming big or small orders), over the watchlist, named stock codes or every code on the scanner, optionally only above a rupiah value, which only book events have. Each browser keeps its own.
_Avoid_: Alert (that is one delivery), trigger, watch

**Alert**:
One market event or heavy side change an alert rule matched, told to the user while Market Ocean is open live, once per browser from the page that holds its alert lock (`use-alert-owner.ts`): a toast on the visible page, a browser notification from a background tab. The same code and kind alert at most once in two minutes, and the browser at most six a minute, across its tabs and reloads.
_Avoid_: Notification (that is one way an alert arrives), signal

**Broker net flow**:
Net broker buying minus selling for an instrument over a period, in rupiah, from end-of-day data. Absent when the feed has no coverage.
_Avoid_: Net flow (that is the live aggressor figure), flow

**Net flow**:
A stock code's buy-aggressor value minus sell-aggressor value over the trading day so far, in rupiah. A trade with no aggressor side, such as an auction match, counts toward neither.
_Avoid_: Broker net flow (that is end-of-day broker buying and selling), delta (that is in lots), Buy/Sell delta % (that is a ratio over a window)

**VWAP**:
A stock code's regular-board value over its regular-board volume for the trading day so far: the day's average traded price, the one the footprint chart draws.
_Avoid_: Avg, average price

**Relative volume**:
A stock code's regular-board volume over the trading day so far, over its Volume baseline at the same minute. Without a Volume baseline, or one with no lots by that minute, it has none. Shortened to RVOL.
_Avoid_: Volume ratio, unusual volume

**Volume baseline**:
A stock code's average regular-board volume up to each minute of the day across the last 20 recorded days before it that it traded on, among the newest 40 recorded days before it, skipping days it didn't trade, days the terminal didn't keep, and partial days; with fewer than 5 such days it has none. The denominator of its Relative volume. Today's trading-day object reads every code's once a day and keeps it.
_Avoid_: Average volume, ADV

**Market Ocean**:
The page that puts the map, the Sonar's scanner and the charts, sweeps and book on one screen, every part of it showing the one selected stock code that a click in any of them picks. Its charts give that code's footprint by the minute, and its day profiles beside the candles. It plays recorded days, but its map and scanner show only today. In Dec 2026 it replaced Market Live Waves (`/market-live`), Market Ocean Bubbles (`/market-bubbles`) and the Order Book Sonar (`/order-book-radar`), each its own page until then; their paths redirect to it. It owns the alerts, sweep alert sounds included, while it is open. Its panes sit in two tab groups that hold the same panes at every width: Market (the map, the Sonar and its events) and Code (the selected code's sweeps, Watchlist sweeps and All codes, in that order). The selected code's readout sits right under its order book at every width; below 1280 px a Watchlist · Book bar is added. Until Dec 2026 a Running trades tab showed the whole market's tape.
_Avoid_: Merged page, combined page, Market Live Waves

**Map**:
Market Ocean's live map of every stock code as a bubble, sized and coloured by figures over a window, grouped by sector.
_Avoid_: Heatmap, bubble chart, Market Ocean Bubbles (the retired page)

**Window**:
The span of trading a bubble's figures cover: the last 30 seconds, the current minute plus the minutes before it (1m, 5m, 15m, 30m, 1h), or the day so far (D). Out of session it ends at the day's last trade.
_Avoid_: Timeframe, period

**Market Summary**:
The page that sums up the whole market's latest sealed trading day: IHSG, breadth, top gainers and losers, the most active codes, sectors, foreign flow and the top brokers. Until today's seal it shows the trading day before. Each part appears once its figures exist, so the parts built from broker totals can come later than the rest, or say they aren't available for a day that is never buildable. On a partial day it names the relay gaps above the parts. Its feature is `market-summary`.
_Avoid_: Recap, EOD report, Broker summary (that is one stock code's brokers over a range of days)

**Breadth**:
One trading day's stock codes split into Up, Down and Unchanged by their last price against their previous close; a code with no trade that day or no previous close is in none of them. Market Ocean's header counts each for today, and its Breadth pane, a tab of its Market group, lists each one's codes; Market Summary counts them for its day, whole and per sector.
_Avoid_: Movers, advancers / decliners

**Day close**:
Each stock code's figures as one trading day sealed them: its last price, the exchange's previous close, open, high, low, value, volume and frequency. Kept for good once the day seals, so its change is always against the exchange's own previous close, right across splits and rights issues and after days a code didn't trade. Market Summary reads it.
_Avoid_: Closing prices, EOD candle (the broker totals' candle is regular board only and has no previous close)

**Top gainers**, **Top losers**:
Market Summary's codes that rose most and those that fell most by their day close's change, ten of each or more on a wide screen, among codes that traded at least Rp1 B on the regular board that day.
_Avoid_: Movers (that reads as breadth), top movers

**Foreign flow**:
Foreign investors' buy value, sell value and net in rupiah over one trading day, from its broker totals' foreign rows: regular-board trades and auction matches, never negotiated crossings. Market Summary shows it for the whole market, lists the codes with the largest foreign net buys and net sells, and gives each code in its other lists its foreign net.
_Avoid_: asing, net flow (that is the live aggressor figure)

**Foreign net**:
Foreign investors' buy value less their sell value over one trading day, in Foreign flow's trades: one stock code's, or the whole market's.
_Avoid_: Foreign flow (that is the buy, the sell and the net together)

**Foreign share**:
The part of one trading day's trading that was foreign: foreign buy plus sell value over all buy plus sell value, both in Foreign flow's trades.
_Avoid_: Foreign ownership (that is holdings), foreign participation

**Top brokers**:
Market Summary's broker codes with the most value bought plus sold, ten or more on a wide screen, across every stock code that day, each with its buy, sell and net, split into its domestic and foreign parts.
_Avoid_: Broker ranking, broker summary (that is one stock code's)

**Most active**:
Market Summary's codes with the most value, volume or frequency that day, ten or more on a wide screen, one ranking at a time, value by default, counting every board.
_Avoid_: Top volume, hot stocks

**Sector change**:
A sector's day move on Market Summary: its codes' changes weighted by each one's value traded that day. Not IDX's sector index, which the terminal doesn't record.
_Avoid_: Sector index, sector performance

**Buy/Sell delta %**:
Buy-aggressor value minus sell-aggressor value, over their sum, for one stock code or sector in a window. It is in rupiah, unlike Delta, which is in lots.
_Avoid_: Net flow, delta (alone)

**Sector**:
A stock code's IDX-IC sector, from IDX's company profiles; Unclassified when IDX lists none for it.
_Avoid_: Industry (for the top level), category

**Broker inventory**:
One broker code's running sum of net lots or value (bought minus sold) for one investor type in one stock code, day by day from the start of a range of days, counting regular-board trades and auction matches. A day counts once it is buildable: at most 0.1% of its trades lack stored broker codes or their stock code, price, lots and board, from the running trades or the broker site's own listing. Any other day is a gap day the sum carries across, and the trades a counted day missed are shown beside the sums. Its lots, and every price, volume and average the chart, the Status line and the Broker summary show beside it, are adjusted; its value is not.
_Avoid_: Position, holdings (those are what KSEI reports), net flow

**Broker summary**:
Each broker code's lots and value bought and sold for each investor type in one stock code over a range of days, its net, its average buy and sell price weighted by lots, and its Freq, from the same trades broker inventory counts. A broker code that traded for both investor types has a row for each; no figure adds the two. From 1100px of the tab's width it docks beside the plot on the Broker inventory chart's right edge; below that it sits full width under the chart. It is always shown: nothing collapses it. It reads the hovered day, else the pinned day, else the drag selection, else the range, and its heading names the days it reads when they aren't the range; its figures, its Buyers / Sellers / All segments with their counts, and its default order (net buyers largest first, then net sellers most negative first) follow what it reads, while the plotted lines stay the range's. Each row has an Inventory sparkline: its broker inventory over the range, with a dot on the marked day and the drag selection shaded. It does the work of the chart's old legend too: each plotted line is pinned at its top in plotted order, in its line's colour, with a dash for each figure where it didn't trade, and with a control to hide or show the line (its chip kept) and one to stop plotting it (a single broker's chip goes; a line a Top 5 chip plots is hidden instead). A click on any other row plots it. Its columns are Broker, Inventory, Net, Avg buy, Avg sell and Freq; a drag on the docked panel's left edge sets its width, between 380px and 900px, which the browser keeps, and from 600px Buy and Sell (lots or value by the Measure) join, each before its average, and Running net, a row's broker inventory through the marked day, after Net while a day is marked. Any header but Inventory sorts the rows below the pinned ones; the default order marks no header, and Net picked sorts strictly by net. The URL keeps the sort and the segment picked, All left out; a hidden line is not kept in it.
_Avoid_: Broker ranking, done summary, legend (the overlay on the plot it replaced)

**Net buyers**, **Net sellers**:
The Broker summary's Buyers and Sellers segments, each row a broker code and investor type, split by its net over what the summary reads (the marked day, else the drag selection, else the range): a net above 0 is a net buyer, largest first; one that traded there with a net of 0 or below is a net seller, most negative first. A broker that didn't trade there is neither, and shows under All with a dash for its net. Both segments' counts count the pinned plotted rows too; the pinned rows stay on top under every segment.
_Avoid_: Top buyers, Top sellers (those are the chart's Top 5 chips), Net buyers table, Net sellers table (the tables under the chart they replaced)

**Status line**:
The row across the top of the Broker inventory chart and the docked Broker summary that names what they read. With a day hovered or pinned, the hovered one winning, it shows that day's open, high, low and close, its change from the close before and its volume in lots, with Clear while it reads the pinned day; otherwise the drag selection's first and last days, how many days it holds, its first open, highest high, lowest low and last close, its price change from that open to that close and its total volume, with Clear, or with no selection the range's first and last days, days and price change. Escape clears a pinned day first, then the selection.
_Avoid_: Header, legend heading, tooltip

**Scale**:
How the Broker inventory chart sets the height of its plotted broker lines. **Own range**, the default, stretches each line across the chart's height by its own lowest and highest net over the range, so every broker's timing reads against the price whatever its size; the right net axis then carries no labels. **Shared** puts every line on one net axis to compare sizes. Each line's tag prints its raw net under either. Only Shared is written to the URL.
_Avoid_: Axis mode, normalize, log scale

**Avg lines**:
Dashed lines across the Broker inventory chart's price axis at a broker's average buy and average sell price, in its line's colour and tagged `AK [F] avg buy 1,245`, over the drag selection, or the whole range with none. Where the plot can't hold every label whole, each label shrinks to its compact form, `AK [F] B 1,245`, and past that the labels that still don't fit fold into one `+N more` marker; the chart's text copy keeps every whole figure. A side the period never traded has none. They show for the focused broker, and with "Avg lines: all" for every plotted line not hidden too. Neither is kept in the URL.
_Avoid_: Price lines (the library's name for any horizontal line), average bands

**Focused broker**:
The broker code and investor type whose Broker summary row, pinned or not, or line tag on the net axis has the pointer, which the chart draws Avg lines for, plotted or not; a plotted one's line stands out and the others dim. Moving off it unfocuses it.
_Avoid_: Selected broker, highlighted line, pinned broker

**Broker totals**:
One day's lots, value and trades each broker code bought and sold in each stock code, by investor type, with each code's daily candle and the day's count of missing trades, built from its held trades once the day is sealed and buildable. Broker inventory and the broker summary sum them over a range.
_Avoid_: Running sums (totals are per day)

**Freq**:
The trades on the side a broker code leans for one investor type over a range of days: the trades it bought in when its net lots are 0 or more, the trades it sold in otherwise. A trade between two sides of one broker code and investor type counts once on each side.
_Avoid_: Frequency (on its own), trade count

**Built day**:
A day whose broker totals are written whole, with the build version that wrote them. A day of a range without one is a gap day, whatever rows it holds.
_Avoid_: Recorded day (that is the tape and its answers)

**Gap day**:
A day of a range with no built day: not yet buildable, or a built day a later batch pushed past the missing allowance, whose broker totals are cleared until it is buildable again. Broker inventory carries its sums across it and the broker summary skips it.
_Avoid_: Incomplete day (a counted day can miss trades too), relay gap (that is a stretch of the live tape)

**Stale day**:
A built day that a later batch corrected, by changing a trade's kept broker codes, filling a trade's fields, or raising N. Its old broker totals stay readable until it is rebuilt, once a quiet spell has passed since the last such batch, or cleared, a gap day, if it is no longer buildable by then.
_Avoid_: Dirty day, outdated day

**Reconcile**:
The daily pass after the seal that pokes each listed day the broker totals DB holds unbuilt or built by an older build version, newest first, until a day's quota of them have accepted. A poke builds a sealed, buildable day; a day that answers it won't takes no slot.
_Avoid_: Backfill (that is the relay's REST fetch of missed trades)

### Corporate actions

**Corporate action**:
A split, reverse split or rights issue of one stock code, with its ex-date and ratio, and for a rights issue its exercise price, as Stockbit lists it. Cash dividends, bonus shares and stock dividends are not corporate actions here.
_Avoid_: Aksi korporasi (in text), event

**Ex-date**:
The first trading day a code trades without what a corporate action gives: the first day on the new basis.
_Avoid_: Effective date, listing date

**Cum close**:
A code's last close before an ex-date.

**Theoretical ex-rights price** (**TERP**):
What a rights issue leaves a share worth on paper: the cum close times the old shares plus the exercise price times the new shares, over the old and new shares together.

**Adjustment factor**:
What a price from before an ex-date is multiplied by. A split's is its old shares over its new, and it divides lots too; a reverse split's is the same, above 1. A rights issue's is the TERP over the cum close, touches prices only, and is 1 when the exercise price is at or above the cum close.
_Avoid_: Ratio (that is the action's own terms)

**Adjusted**:
Said of a price, lots figure or average once every applied corporate action up to today has multiplied it by its adjustment factor, so a day reads on today's basis in every range. Rupiah value and Freq are never adjusted. The Broker inventory chart shows adjusted figures only, and marks each ex-date with its action and ratio, `SS 1:5`, adding `· not adjusted` for a rights issue whose factor is 1 and `· held` for a held corporate action.
_Avoid_: Normalised, back-filled

**Corporate-action reply**:
One answer of Stockbit's corporate-action list for a split, reverse split or rights issue, as the relay received it: the list, the year asked for if any, when it arrived, and the raw body. Kept whole in ArchiveDb and never changed or removed, so every parse reads the same replies.
_Avoid_: Corporate-action response, payload

**IDX day summary**:
IDX's own trading summary of one date: every code's close and previous close. The corporate-action check reads it for a cum date or ex-date with no Day close; each date's is read once, kept whole and reused.
_Avoid_: Stock summary (alone), IDX close

**Held corporate action**:
A corporate action whose adjustment factor disagrees with its day close beyond the rounding to a tick: the exchange's previous close on the ex-date over the cum close, which the exchange sets from the action's terms. One held only for want of a Day close is checked again against the IDX day summary of that date. It applies nothing until an admin applies the factor from Stockbit's terms or the day close's, or dismisses it.
_Avoid_: Pending, unverified

**Waiting corporate action**:
A corporate action that can't be checked against its day close yet: its ex-date comes after the newest sealed day, or its code hasn't traded since. It applies nothing, and each sealed day checks it again, so it becomes applied or held without an admin.
_Avoid_: Pending, unchecked

**Corporate actions status**:
What the corporate actions as a whole ask of an admin, on their admin page. **Current**: every one is applied or dismissed. **Waiting**: one is a waiting corporate action. **Needs attention**: one is held. Needs attention outranks waiting. With none stored, **Nothing archived** stands in its place. An admin applies a held one's factor from Stockbit's terms or its close-derived factor, or dismisses it; dismisses an applied one; and restores a dismissed one, to applied with the factor it had, or else to held. Each records the factor's basis and the admin who resolved it.

### Freshness

**Feed**:
A source the terminal draws figures from, such as a price feed or a broker end-of-day feed.

**Feed label**:
The letter the page shows for a broker feed in place of its broker site's name, set in `src/lib/feed-label.ts`. The wire, each recorded day and the Relay extension keep the site's name.

**Relay**:
The browser extension's path that captures a broker site's live data from the owner's signed-in session and forwards it to the terminal, which keeps each trading day and serves it to viewers. Each broker site it relays from is its own feed.

**Standby feed**:
The feed whose running trades are held back while the main feed's arrive, and enter the day only once those stop. Ajaib stands by for Stockbit; `src/server/market-live/standby.ts` decides when its trades are in use, which the chart header shows as BACKUP. Only its trades stand by: its order books and prices fall back by freshness.
_Avoid_: Secondary feed, failover

**Provenance**:
Which feed a figure came from and its as-of.

**As-of**:
The instant a figure was last true at its source.

**Freshness**:
How current a figure is relative to its feed: live, delayed, end-of-day, stale, unavailable, or demo. Live means arriving now; it does not mean the feed is licensed. Delayed means arriving, but with a feed lag far behind the exchange.

**Feed lag**:
How long after the exchange's trade time a relayed running trade first reached the terminal. A quiet feed has no feed lag, only an old as-of.
_Avoid_: Tape lag, delay, latency

**Market phase**:
The part of the trading day the exchange is in: pre-opening, session 1, break, session 2, pre-closing, post-trading, closed, or holiday. A quiet feed in a phase where no trades are expected is still live.
_Avoid_: Market status, session (for the whole day)

**Recorded day**:
A past trading day the terminal kept, fixed after the day closes but for a **board correction**, that a viewer can replay.
_Avoid_: History, archive day

**Partial day**:
A recorded day with a relay gap of a minute or more inside session 1 or 2. Its volumes miss what traded during the gap, so a Volume baseline leaves it out.
_Avoid_: gappy day, incomplete day

**Hot day**:
A recorded day whose broker codes can still change: not yet complete, and among the newest ten trading days.

**Cold day**:
A recorded day whose walk is done, or one older than ten trading days. It is fixed for good, takes no more broker codes, and is replayed the same way.
_Avoid_: Archive day, archived day

**Move**:
How a hot day turns cold: after the day ends and outside streaming hours, its views are stored as they will be replayed, then it is marked cold. It takes broker codes until its first step runs, and none after. Each night the newest hot days are asked to move, then a few older ones, oldest first; a day not yet due is asked again the next night.
_Avoid_: archiving, migration

**Relay gap**:
A stretch of a market phase that expects trades during which no feed was arriving, so the terminal holds no trades for it. Shown as not recorded, both live and on a recorded day. "Not recorded" also marks a code's order book and book heatmap on a day that never recorded that code's order book: that is not a relay gap. One feed dropping while the other still arrives is not a relay gap, and neither is a delayed feed.
_Avoid_: Outage, missing data

**Market conditions**:
What a trading day tells every viewer besides the figures: the market phase, each feed's freshness, whether the standby feed's trades are in use, and the relay gaps so far. Sent in every snapshot, and in a delta whenever any of it changed; the chart header shows them.
_Avoid_: Market status, status bar

**Replay cursor**:
The moment of a recorded day the page shows: the chart, watchlist, order book and sweeps all read as of it. The time it stands at is the **replay time**.
_Avoid_: Playhead, timestamp

### Shareholding

**Shareholding report**:
One file IDX publishes on its Data Kepemilikan Saham page, as of one date. It is kept exactly as published.
_Avoid_: Ownership filing, kepemilikan file

**Report kind**:
Which of IDX's four shareholding reports a file is: holders above 5% (daily), holders above 1%, holdings by investor type, or holdings by investor classification (each month-end).
_Avoid_: Report type, category

**Shareholding archive**:
Every shareholding report the dashboard has kept, each version of it included. Nothing in it is ever overwritten or removed.
_Avoid_: Ownership archive, IDX archive

**Archive run**:
One pass that compares IDX's list of shareholding reports with the shareholding archive and stores any report, or new version of one, that the archive lacks. The schedule starts one twice a day, and an admin can start one when none is in progress. It ends **complete**, **partial** (some reports could not be stored, and wait for the next run) or **failed** (IDX's list could not be read).
_Avoid_: Sync, scrape; job, which is what runs

**Expected report**:
A shareholding report IDX should publish: a holders-above-5% report for each trading day, and each of the other three report kinds for each month-end, from the first its kind holds in the shareholding archive, or, for holders above 5%, from the first published as a disclosure. A month-end kind has one a calendar month, whichever date in the month it bears.
_Avoid_: Scheduled report, due report

**Missing report**:
An expected report the shareholding archive lacks, dated between the first and newest dates it holds of that kind. For holders above 5% the first is that of the first list published as a disclosure, and a day held as a disclosure's PDF isn't missing. A weekend or market holiday is never missing, nor a day before 2025, where IDX's trading schedule doesn't reach.
_Avoid_: Gap, hole, not parsed yet (which the archive holds)

**Late report**:
An expected report the shareholding archive lacks after its deadline, whether or not a newer one is held. The deadline is the evening archive run on the second trading day after its date for holders above 5%, and on the seventh day of the next month for the other three kinds. A report is late only once an archive run started at its deadline or since could read IDX's list. A holders-above-5% report of a day before 29 May 2026, when IDX's list of them starts, is never late. Judged on Production only.
_Avoid_: Overdue, delayed (a freshness state)

**Missed run**:
A run the schedule should have started and didn't, with no run of its kind in progress then and none started since. Judged on Production only, the one stage whose schedule starts runs.
_Avoid_: Skipped run, late run

**Archive status**:
What the shareholding archive as a whole asks of an admin. **Current**: nothing needs attention and nothing waits. **Waiting**: the next run is expected to settle what is left, a stale or not yet parsed date or a run in progress. **Needs attention**: a last finished run that failed or was partial, a sector run that failed or kept the old table, a report of an unknown kind in the last archive run, a missed run, or a late report. Needs attention outranks waiting. An archive that holds no report has no status: **Nothing archived** stands in its place.
_Avoid_: Health, parse status, outcome (which is one run's)

### Disclosures

**Disclosure**:
One announcement IDX publishes on its Keterbukaan Informasi page, for a listed company, fund, bond, broker or IDX itself, identified by when it was published and its number. Each listing of it that differs is kept as a revision, and nothing stored is ever changed; a correction is a disclosure of its own.
_Avoid_: Announcement, pengumuman, filing, news

**Disclosure version**:
The Indonesian or the English text of a disclosure, with the attachments IDX lists for that language. A disclosure may have only one of the two for a while.
_Avoid_: Translation, listing, edition

**Revision**:
One listing of a disclosure version as IDX gave it: the first stored, or a later one whose title or attachments differ from the current revision's. The newest is the version's **current** revision; it decides the disclosure category and what is parsed. An earlier revision stays stored with its attachments.
_Avoid_: Version (which is a language's), edition, amendment, correction (which is a disclosure of its own), re-listing

**Disclosure category**:
Which one of the dashboard's own fixed list a disclosure belongs to, such as a register report, an ownership change or a financial statement; **Uncategorized** when none fits, or while only its English version is stored. It is decided from the title IDX lists for the disclosure's Indonesian version, never from its form (which marks the kind of security) or its files, and decided again for every stored disclosure whenever the list's rules change; until then, one whose category the new rules no longer have keeps it under its stored name. A correction is categorized as what it corrects.
_Avoid_: Type, kind (which a shareholding report has), form, Form_Id (which is IDX's own code)

**Not categorized yet**:
Said of a disclosure whose Indonesian version is stored but has never been given a disclosure category, because its title isn't read yet or it was stored before categories existed. It is apart from Uncategorized, which a disclosure is once decided when no category fits. One decided under older rules is not this: it keeps its stored category until a run decides it again.
_Avoid_: Uncategorized, pending, undecided

**Parsed category**:
A disclosure category the dashboard has a parser for and an admin has turned parsing on for. Its disclosures are read into rows of their own by its own parse run; turning it off stops reading new ones and keeps what was read.
_Avoid_: Enabled category, selected category

**Register report**:
A disclosure a company files each month of who holds its securities, which IDX titles "Laporan Bulanan Registrasi Pemegang Efek" (LBRE), or a correction of one, a disclosure of its own. It reports one month, its **period**, and from April 2026 on ends in a table of the company's ultimate beneficial owners. One filed under another title is a register report when its file is headed as one.
_Avoid_: LBRE in text, monthly report; report, which is a file of the shareholding or KSEI archive

**Ownership change**:
A disclosure in which a holder, or a company's director or commissioner, reports buying or selling a listed company's shares: what it held before and after, when, at what price and why. It is what the holder reported, separate from the above-5% holders IDX reports each day.
_Avoid_: Insider trade for the disclosure (the Insider tab lists them), transaction report, LK; holder move, which Investor Harbor draws

**Disclosure archive**:
Every disclosure the dashboard has kept, both versions, every revision of each and every attachment of each revision. Each distinct file is stored once, however many attachments list it. Nothing a disclosure listed is ever lost or changed. It is separate from the shareholding and KSEI archives.
_Avoid_: Announcement archive, IDX archive

**Disclosure run**:
One pass that compares IDX's Keterbukaan Informasi list with the disclosure archive and stores any disclosure, version, revision or attachment the archive lacks, newest first: the recent days first, then the older days not yet complete, those already begun before any other, back toward IDX's first disclosure day. The schedule starts one every 15 minutes, and an admin can start one when none is in progress. With budget left, it also lists a few complete days from 1 April 2026 on once more, each once, for the revisions IDX listed after they were stored. It ends **complete**, **partial** or **failed** (IDX's list of a recent day could not be read; an older day's is left for the next run, and the run ends partial).
_Avoid_: Archive run, which is the shareholding archive's; backfill run; sync, scrape

**Attachment migration run**:
One pass that moves the attachments the disclosure archive stored before each distinct file was kept once: each one's file is stored once, then the copy at its path gives way to a pointer to that file. It takes them in a fixed order, a bounded number a run, and leaves the rest for the next run. Only an admin starts one, when none is in progress; the schedule never does. It ends **complete** (none is left), **partial** (more wait, one couldn't be moved, or a step failed) or **failed**.
_Avoid_: Dedup run, blob migration, backfill (which is the disclosure days')

**Disclosure day**:
The disclosures IDX published on one Jakarta date. A day older than the recent days is **complete** once every disclosure, version and attachment IDX listed for it is stored or unavailable; runs never list it again, but for one more listing of a day from 1 April 2026 on for its revisions. A revision whose attachment waits makes its day incomplete again.
_Avoid_: Complete, which is a day's broker codes; covered day

**Recent day**:
Today's disclosure day and each of the 6 before it. Every run lists them again, so a recent day is never complete and is not incomplete either.
_Avoid_: Open day, incomplete (which an older day is)

**Unavailable attachment**:
An attachment IDX lists that no run could download for 7 days. It is recorded as such and no run tries it again; an admin can, and once stored it is unavailable no more.
_Avoid_: Missing file, dead link

**Not found**:
Said of an attachment whose last download IDX answered 404. It still waits and becomes unavailable like any other, but it is never stuck and, unavailable, never asks for attention; another answer on a later download ends it.
_Avoid_: Gone, deleted, dead link

**Stuck**:
Said of an attachment that could not be downloaded or stored, or of an older disclosure day that could not be listed, for 24 hours while runs still retry it. Only failed downloads make an attachment unavailable; one the dashboard's own storage refuses stays stuck. A not found attachment is not stuck unless storing it failed too.
_Avoid_: Failing (which may be minutes old), late

**Backfill**:
The disclosure days older than the recent ones that aren't complete yet, back to IDX's first. It is done when none is left.
_Avoid_: Backlog, history sync

**Disclosure status**:
What the disclosure archive as a whole asks of an admin. **Nothing archived**: it holds no disclosure yet, so it asks for its first run. **Current**: the recent days have nothing waiting, the backfill is done and the last finished run did not fail. **Waiting**: the next runs are expected to settle what is left: attachments waiting in the recent days, backfill days left, a last finished run that failed and needs no attention yet, or disclosures still categorized by older rules. **Needs attention**: no run has read IDX's lists for an hour (off Production, the last finished run failed), something is stuck, an attachment other than a not found one became unavailable in the last 7 days, the last finished run skipped a listing entry, while the register report is parsed the last finished register-report parse run failed or was partial or a scheduled one was missed, or, while ownership change is parsed, ownership-change parse runs have found Workers AI refusing for an hour with no answer between, an answer that refuses being none (a stage without Workers AI, or a store that couldn't be reached, never counts). Nothing archived outranks the others, and needs attention outranks waiting; a run in progress changes nothing.
_Avoid_: Archive status, which is the shareholding archive's; health

**Run log**:
The disclosure runs, the register-report parse runs and the attachment migration runs by WIB day, newest first: the disclosure archive's day log, under the name its page gives it. It differs from a day log in what it shows first and what it folds. It shows the recent days, and the rest of the 30 once asked. Today starts open and every earlier day closed; a closed day still shows its runs that are not complete, except a partial run that only spent its budget. An open day, today too, folds its runs that stored, parsed or moved nothing and are complete or only spent their budget. Its Not complete filter leaves out the partial runs that only spent their budget, and it lists no run the schedule is still to start.
_Avoid_: Day log, which is the shareholding and KSEI archives'; recent runs, history

**Disclosure list**:
The admin page that lists the disclosure archive's disclosures, newest day first, filtered by disclosure category, stock code, day range and title. Each row shows its current revision's title and its current revisions' attachments, opens the archive's stored copy of each and, when its disclosure has been parsed, shows what was read from it. A disclosure with an earlier revision is marked **revised**, and opened shows each earlier revision with its attachments. A disclosure stored only in English is listed as Uncategorized, with no title or stock code.
_Avoid_: Disclosure browser, disclosure feed, disclosures page (which is the disclosure archive's status)

### Profile snapshots

**Profile snapshot**:
The dashboard's dated copy of what IDX's profile of a listed company showed: its directors, commissioners, shareholders and subsidiaries, each list a version with the dates the dashboard first and last saw it, and the company's listing. IDX dates none of it. It holds no contact details, and nothing is drawn from it.
_Avoid_: Company profile, which is IDX's page; board history, since a change is seen up to a week late

**Profile snapshot run**:
One pass that reads IDX's profile of every listed code and stores each list that changed. The schedule starts one a week, an admin can start one, and one is in progress at a time. It ends **complete**, **partial** (a company couldn't be read, or a list that had rows came back empty, and each keeps its last copy) or **failed** (IDX refused a request, 10 companies failed in a row, or a step failed).
_Avoid_: Archive run, which stores reports; sector run; crawl, scrape

### KSEI

**KSEI report**:
One monthly zip KSEI publishes on its Statistik Efek or Kepemilikan Efek page, covering one month up to its period end. It is kept exactly as published.
_Avoid_: KSEI file, Balancepos file

**KSEI report kind**:
Which of KSEI's two monthly reports a file is: **Securities statistics** (Statistik Efek) or **Securities holdings** (Kepemilikan Efek, holdings by investor type).
_Avoid_: Report kind, which is IDX's

**Empty holdings report**:
A Securities holdings report with no equity in it, such as the one KSEI published for the 31 December 2021 holiday, which holds only government bonds. The KSEI archive keeps it as it keeps every report, but it is no month's report: nothing is parsed from it, and it is not a parse failure.
_Avoid_: Stub, bad report, parse failure

**KSEI archive**:
Every KSEI report the dashboard has kept, each version of it included. Nothing in it is ever overwritten or removed. It is separate from the shareholding archive.
_Avoid_: KSEI mirror, shareholding archive

**KSEI archive run**:
One pass that compares KSEI's lists of reports with the KSEI archive and stores any report, or new version of one, that the archive lacks. The schedule starts one each day, and an admin can start one when no KSEI archive run is in progress. It ends **complete**, **partial** (a list or some reports could not be read or stored, and wait for the next run) or **failed** (neither list could be read).
_Avoid_: Archive run, which is IDX's; sync, scrape

**Report index**:
One row per archived version of a report, in either archive, kept in ArchiveDb so the admin pages read the totals, coverage and parse coverage without listing the archive. The archive stays the truth: the index is rebuilt from it, and each archive run first adds any version the index lacks.
_Avoid_: Report table, manifest, catalog

**ArchiveDb**:
The database, near where the admin pages are served, that holds the report index of both archives and every run. The reports themselves stay in the archives. Runs recorded before ArchiveDb held them are copied in once for each kind of run, starting the first time that kind is read or started there. A copy can take several page loads or starts. Until it finishes, each one answers that the archive's runs are still being copied into ArchiveDb.
_Avoid_: Archive database for the archives themselves, which are buckets of reports

**Deep backfill**:
A KSEI archive run an admin starts that also looks for KSEI reports older than KSEI's lists, by filenames known from elsewhere and by guessing each month's period end. A guess that finds an empty holdings report stores it and guesses on, earlier in the month, and a month whose held Securities holdings reports are all empty is looked for again, from the day before the earliest. Scheduled runs never do this.
_Avoid_: History run, full sync

**KSEI listing range**:
The months KSEI's lists cover: the 36 ending at the last calendar month that has ended. It rolls forward a month at a time, so a month that leaves it is listed nowhere.
_Avoid_: Window, listed years

**KSEI coverage**:
Each KSEI report kind's months from November 2018, and whether the KSEI archive holds each: **held**, **not archived yet** (absent, in the KSEI listing range or the running month, not late), **late** (a late KSEI report), **not found** (older than the range, and the latest Deep backfill that ended with its finds looked and KSEI had no file) or **never looked for** (older than the range, and that Deep backfill neither stored it nor learned that KSEI had no file: it didn't probe for it, its probe failed, or it couldn't store the file). The running month is in it, for both kinds, only once either kind holds it.
_Avoid_: Parse coverage, which is how far held months are parsed; gap for all four

**Late KSEI report**:
A KSEI report in the KSEI listing range that the KSEI archive lacks after its deadline, the KSEI archive run on the seventh day of the month after its own. It is late only once a KSEI archive run started at its deadline or since could read its kind's list. Judged on Production only, and not while the archive is empty.
_Avoid_: Overdue, missing, delayed (a freshness state)

**KSEI archive status**:
What the KSEI archive as a whole asks of an admin. **Current**: no report is late and every held Securities holdings report is parsed. **Waiting**: the next run is expected to settle what is left, a stale or not yet parsed month or a run in progress. **Needs attention**: the last finished KSEI archive run (a Deep backfill included) or KSEI parse run failed or was partial, a scheduled run of either didn't start, a report is late, or a month is empty and no Deep backfill has looked for it again since it became so. Needs attention outranks waiting. Months not found or never looked for don't change it. An archive that holds no report has no status: **Nothing archived** stands in its place.
_Avoid_: Archive status, which is the shareholding archive's; health

**Run**:
One pass of an archive (an archive run, a KSEI archive run or a disclosure run) or one parse run (a classification parse run, an investor-type parse run, an above-1% parse run, an above-5% parse run, a register-report parse run, an ownership-change parse run or a KSEI parse run), or one profile snapshot run. What they share (a run id, its outcome, one run of each in progress at a time) is said of a run. Every run is recorded in ArchiveDb, and starting one claims it there: of two starts of one kind at once, one starts the run and the other is refused.
_Avoid_: Archive run for both, which is IDX's; job, which a run is one execution of

**Job**:
What runs, on a schedule or when an admin starts it, such as the archive run, a kind's parse run, the profile snapshot run or the sector run. A run is one execution of it.
_Avoid_: Run for the job itself, task

**Day log**:
The runs of the shareholding or the KSEI archive, its parse runs and, for the shareholding archive, its profile snapshot runs over the past 30 days, by WIB day, newest first. Today shows in full, with the runs the schedule is still to start on Production. An earlier day folds its **quiet runs**, which were complete and recorded no count above 0. The KSEI archive's also folds quiet days next to each other, whose runs are all quiet, to one line. Opening a run shows its whole record. The disclosure archive's is its **run log**, which shows and folds otherwise.
_Avoid_: Recent runs (an archive run's alone), history

### Holdings

**Parsed holdings**:
What the dashboard has read out of its archived holdings reports, one set of rows per report date: the newest archived version of a month replaces the older one whole, so a month is never read half old and half new.
_Avoid_: Holdings database, parsed data

**Parse failure**:
A month a parse run picked to parse but couldn't: most often its archived report doesn't match what the parser expects, such as an unknown header or a row whose holdings don't add up to its total, but also its report missing from the archive, or the parsed holdings unwritable after retries. Nothing of it is stored: the month keeps its earlier parsed holdings, or stays absent. A report the parser rejected is parsed again only by a run an admin starts, or once its month has a newer version or the parser a new version; a month that failed for any other reason is tried again by the next run. Only the run that met the failure is partial for it.
_Avoid_: Parse error, bad month

**Investor classification**:
One of the 39 categories a KSEI account holder assigns an investor through know-your-customer checks, such as Mutual funds, Pension funds or Individual.
_Avoid_: Investor type, which is KSEI's 9

**Origin**:
Whether holdings are **local**, **foreign**, or **combined**. A month whose report doesn't split local from foreign (IDX's classification reports before September 2026) has combined holdings only; a split month also has combined, their sum. The Holdings tab's origin switch labels combined **All** (`?origin` left out), and a panel's note says "all holdings" or "all scripless shares" for it.
_Avoid_: Domicile

**Classification holding**:
One stock's scripless shares held by one investor classification and origin, as of a classification report's data date. A classification and origin with no holding holds 0.
_Avoid_: Ownership row, class holding

**KSEI holding**:
One stock's scripless shares held by one of KSEI's 9 investor types and one origin, local or foreign, as of a Securities holdings report's period end. Every equity in the report has them, priced or not. A type and origin with no holding holds 0.
_Avoid_: Balancepos row, type holding

**Investor-type holding**:
One stock's scripless shares held by one KSEI investor type and origin, split into ≥5% holders and <5% holders, as of an investor-type report's data date. A type and origin with no holding holds 0 in both.
_Avoid_: Type holding, which reads as KSEI's; band row

**KSEI investor type**:
One of KSEI's 9 parent categories of investor: ID (Individual), CP (Corporate), MF (Mutual fund), IB (Financial institution), IS (Insurance), SC (Securities company), PF (Pension fund), FD (Foundation) and OT (Others). The stock page groups investor classifications into them by a fixed mapping, which never matches KSEI's own type totals exactly.
_Avoid_: Investor group, category

**Classification parse run**:
One pass that parses each holdings-by-investor-classification report in the shareholding archive whose newest version, or the parser's version, hasn't been parsed into classification holdings. The schedule starts one each day, an hour after the evening archive run, and an admin can start one when none is in progress. It ends **complete**, **partial** (some months it picked could not be parsed) or **failed**.
_Avoid_: Archive run, which stores reports; import, sync

**Investor-type parse run**:
The same pass for holdings-by-investor-type reports, parsed into investor-type holdings, on its own schedule and in its own progress. It ends **complete**, **partial** or **failed** as a classification parse run does.
_Avoid_: Archive run; IDX parse run

**Above-1% parse run**:
The same pass for holders-above-1% reports, parsed into ≥1% holders, on its own schedule and in its own progress. It ends **complete**, **partial** or **failed** as a classification parse run does.
_Avoid_: Archive run; holder parse run

**Above-5% parse run**:
The same pass for holders-above-5% reports, parsed into above-5% holders, one trading day per report rather than one month, on its own schedule and in its own progress. A trading day with no such report is parsed from the PDF IDX published its list in as a disclosure, from 6 December 2023 on. It ends **complete**, **partial** or **failed** as a classification parse run does.
_Avoid_: Daily parse run; archive run

**Register-report parse run**:
One pass that reads each register report in the disclosure archive that the parser's version hasn't read, newest first, into its ultimate beneficial owners: the disclosures its category puts there, and those of other categories under a title that may be one's, kept only when the file is headed as one; a disclosure still categorized under older rules waits. The schedule starts one each day with the other parse runs, and an admin can start one when none is in progress, both only while the register report is a parsed category. A report that can't be read fails alone, keeps its earlier rows and is read again only by a new parser version. A report is read again, too, once its current revision has a different main file from the one read; a revision that lists the same file again reads nothing again. It ends **complete**, **partial** (some reports failed, or their stores couldn't be reached) or **failed**.
_Avoid_: Disclosure run, which stores disclosures; LBRE run

**Ownership-change coverage**:
How many ownership changes the current parser version, its rules, model and prompt, has **parsed** (of which some don't add up), **failed**, or not read yet, **waiting**, with the disclosures that don't add up or failed listed. Waiting counts every ownership change whatever its rules and attachments, so one still categorized under older rules, or with an attachment neither stored nor unavailable, waits too.
_Avoid_: Parse coverage, which is of a kind's archived months

**Register-report coverage**:
For each period, the companies whose register report is **parsed**, **failed** or **missing**. Of a company's several reports of a period, the last published counts. Missing is a stock in the period's investor-classification report with no register report read, whether it wasn't filed, isn't archived or waits for a run, and isn't known until that report is parsed. A failed report whose period couldn't be read counts in the month before its publish day's.
_Avoid_: Parse coverage, which is of a kind's archived months

**Not adding up**:
The mark on a holder's report in an ownership change whose own figures contradict each other, with the reason, a short phrase of what they show. A report has the mark exactly when it has a reason, and shows the first that fits, its shares' before a date's:

- **Unchanged holding**: the shares before and after are the same, but the transactions listed don't cancel out.
- **No transaction**: the holding changed, but none is listed.
- **Reversed**: the shares bought or sold are exactly the change, the other way.
- **Whole holding**: the amount listed equals the holding before or after, not the change.
- **10 or 100 times**: the amount listed is exactly that many times more or less than the change, the same way.
- **Gap**: any other difference, in shares. An other transaction doesn't say which way it goes, so when that leaves several gaps the smallest shows, as "at least".
- **Date**: a transaction's date isn't a real date, or is after the disclosure's.

The reason states what the figures show, never why the filer wrote them. It is worked out from the stored rows when shown (`src/domain/not-adding-up.ts`).
_Avoid_: Invalid, wrong; parse failure, which stores no rows

**Ownership-change parse run**:
The same pass as a register-report parse run, for ownership changes, on its own schedule and in its own progress, while ownership change is a parsed category. Plain rules read the text of the two machine-made forms, KSEI's AKSes form and IDX's e-reporting form, each table cell by the column it sits under, and Workers AI the text of any other layout, or of a form whose fields the rules can't tell apart, that lacks a field they read or that states a value they can't read; a file with no text, a scan, isn't read, nor one our reader can't read or that holds more text than it takes. A disclosure waits until each of its attachments is stored or unavailable. Its other files are read too when the main one holds no figures. An answer whose shares or dates don't add up keeps its rows, marked as not adding up, since a disclosure can itself be wrong, while shares left unstated are taken as adding up; an answer that can't be read, or files that hold no figures, are a failure of that one disclosure. So is an answer of Workers AI with a share figure that isn't in the file's text as a whole number, unless another file gives figures: it names the figure, and the disclosure's earlier rows go. Workers AI that can't be reached, or that refuses in its answer, leaves it for the next run. A run reads at most 400 changes: the parse cron starts one each day, and while the last ended leaving more it could read that day, another starts each hour. A daily spend cap on Workers AI of 10,000 neurons, its free daily allowance, counted by WIB day across runs, leaves the changes that need it for the next day, and the day's later runs pass over them; the rules read on. An ownership change is read again once its current revision has a different main file from the one read, as a register report is. It ends **complete**, **partial** or **failed** as a register-report parse run does.
_Avoid_: Disclosure run, which stores disclosures

**KSEI parse run**:
One pass that parses each month's Securities holdings report in the KSEI archive whose newest version, or the parser's version, hasn't been parsed into KSEI holdings, from November 2018 on. A month's report is its latest period end that isn't an empty holdings report. The schedule starts one each day, an hour after the KSEI archive run, and an admin can start one when no KSEI parse run is in progress. A report that doesn't read exactly as expected is rejected whole and keeps the month's earlier holdings. It ends **complete**, **partial** (some months it picked could not be parsed) or **failed**.
_Avoid_: KSEI archive run, which stores reports; import, sync

**Parse coverage**:
Each archived month a parse run reads (each trading day archived as a report or as a disclosure's PDF, for an above-5% parse run), of a Report kind or a KSEI report kind, and how far it is parsed: **parsed** (from its newest version, by the current parser), **stale** (from an older version or by an older parser, so the next parse run parses it again), **failed** (the last parse run that tried it had a parse failure on it), **empty** (a KSEI month whose held Securities holdings reports are all empty holdings reports), or **not parsed yet** (never parsed). A failed month may still have its earlier parsed holdings. A shareholding report kind's also marks its missing and late reports, which the archive doesn't hold, so they are in none of these states.
_Avoid_: KSEI coverage, which is whether the KSEI archive holds each month; parse status

**Retail / institution**:
Retail is the holdings of the Individual KSEI investor type; institution is every other type's.
_Avoid_: Retail investors meaning any small holder

**Scripless / scrip shares**:
Scripless shares are a stock's shares held electronically in KSEI accounts, the shares every holding counts. Scrip shares are the rest of its listed shares, still held as paper certificates: listed shares less scripless shares, both from the same report. Shareholders composition takes listed shares from KSEI's Securities holdings report of the same date, and without one, scrip is unavailable. Holder size takes them from the investor-type report's shares outstanding. Major holders counts each ≥1% holder's scrip, from the above-1% report, so its percentages are of listed shares, scrip included.
_Avoid_: Free float, which is a different measure

**Stock page**:
The page of one stock, `/stocks/<code>`, open to every signed-in member: its broker inventory first, then who holds the stock, from parsed holdings, then its Insider tab.
_Avoid_: Ownership page, stock detail

**Holdings month**:
The one month the stock page's holdings panels show, chosen from every month any of their reports has, the newest by default, with one origin beside it. Each monthly panel shows its own report's month at or before it, and says so when that is an earlier month; a panel with no month at or before it shows it has none. Daily holders keeps its own trading day.
_Avoid_: As-of month, page month, period

**Shareholders composition**:
The stock page's panel of one classification report month: the stock's total scripless shares, scrip against scripless, retail against institution, and each KSEI investor type's share of an origin, against the month before.
_Avoid_: Ownership mix, holder breakdown

**Holder size**:
The stock page's panel that splits a stock's shares between ≥5% holders, <5% holders and scrip, for the whole stock and for each KSEI investor type, one investor-type report month against the month before, or across every month the stock has. Its local/foreign split is IDX's.
_Avoid_: Ownership concentration, block holders

**≥5% holders / <5% holders**:
A ≥5% holder is one investor holding at least 5% of a stock's shares outstanding in scripless form; every other holder is a <5% holder. IDX's investor-type report splits each investor type's holding between the two. A large holder's stake spread over several types can count partly as <5%, so the split by type is approximate.
_Avoid_: Minor holders, insiders (the holders the Insider tab lists, who may hold less), block holders

**Major holders**:
The stock page's panel that lists a stock's ≥1% holders for one above-1% report month, each against the month before, with the stock's listed shares split among them, and every holder's share across every month the stock has. Every earlier ≥1% holder of the stock stays listed below them as Off list since the month it left. A calendar month with two above-1% reports shows the newer one that lists the stock.
_Avoid_: Shareholder list, top holders, ≥5% holders (Holder size's band)

**Daily holders**:
The stock page's panel that lists a stock's above-5% holders for one trading day, each against the trading day before, with every securities account each holds through, the stock's listed shares split among them, and the holder moves of each over the last 20 trading days. Every earlier above-5% holder of the stock stays listed below them as Off list since the day it left.
_Avoid_: Block holders, ≥5% holders (Holder size's band), Major holders

**Insider tab**:
The stock page's tab that lists the stock's parsed ownership changes and the KSEI moves none of them accounts for, newest first, an ownership change by the day it was published and a KSEI move by its trading day, the ownership changes first within a day. It can show either source alone, **Filed** or **KSEI**; its buy and sell filters keep ownership changes only. Its broker filter offers every broker code found for the stock, reported or inferred, on any of its rows, never the custodian without a code, and keeps the rows of either source that list the one picked, each still with all its brokers. An ownership change has one row for each holder it reports: what it held before and after, its buys, sells and other transactions summed on the row, their purposes as filed, and a link to each source: **IDX** for the file as filed, and **KSEI** for the stock's Daily holders on the day of a KSEI move the ownership change accounts for, whose brokers the row then names. The row lists its brokers, reported and inferred together, the most lots first, and says how many of its days have one when some have none, a day with both buys and sells counting as two. It opens to its transactions, each as filed, a buy or sell with its reported broker, else its inferred one, whose running trades it opens, else why none is named: **Several possible** when the trades and the KSEI moves don't point to one alone, **No match**, **No broker data** for a day that isn't a built day, or **Not matched yet**. A row none of whose days has a broker says why too, or **None named** when its days differ in why. Shares, shown in lots, and prices are as filed, a KSEI move's shares as KSEI lists them, never adjusted for corporate actions, but for a KSEI move of the day whose list first counts a split's new shares: its change and what the holder held before are in the new shares. Insider net buying stands above the list and counts ownership changes alone, and a row with a transaction that is no insider trade is marked **Not counted**, or **Some not counted** when another is one, with the reason, whatever its age. A row of an ownership change that insider net buying can't read, or that is older than those it reads, has no such mark. "Insider" here covers every holder an ownership change or a KSEI move reports: directors and commissioners, and holders above 5% who are neither, nominees and custodians among them. A director's or commissioner's row is marked as one, a KSEI move by the role its holder's newest ownership change for the stock states, and a row whose ownership change doesn't say is marked as not stated; its Directors and commissioners filter keeps the rows so marked, of either source. An ownership change that doesn't add up is listed with a mark of its own in place of that one. A correction and what it corrects are both listed, the correction marked as one. While older ownership changes are still being read, it says how far back it has read.
_Avoid_: Ownership changes tab; insider meaning only a director or commissioner; Daily holders (the whole daily above-5% list)

**Reported broker**:
The broker code, or the custodian without one, that the daily above-5% report shows a holder's shares moved through. The Insider tab shows it plain, and it stands wherever an inferred broker would say otherwise. A day's buys and sells have the broker of the KSEI move that is that trade's own, or of all the moves the whole ownership change's shares agree with. Those of the whole count only when no other ownership change has one of these moves, by a trade or by its own whole shares: else the day has no reported broker, and goes by the running trades. Where those are several brokers and the record doesn't tell which one a trade went through, as for a day with both buys and sells, whose one move is the net, the row alone lists them, and the day counts as having one. There an inferred broker is shown only when it is one of them, or when the record leaves the broker open: it names a custodian without a code, whose clients trade through any broker, or leaves an account unnamed.
_Avoid_: Confirmed broker, account broker

**Inferred broker**:
The one broker code the running trades point to for a holder's buys, or its sells, of one stock on one transaction day, where there is no reported broker: it alone traded at least the filed lots at every filed price, or its whole day equals them in lots and value. When no broker fits the filed day, only the second counts two trading days earlier, as some ownership changes state the settlement day. It can be wrong, so the Insider tab marks it with a `~`. None is named where several brokers fit, or could but for trades the day lacks, where none does, or where the reported brokers of a day the record can't tell apart are others.
_Avoid_: Matched broker, likely broker, insider's broker

**KSEI move**:
A Daily holder move of an above-5% holder, Up, Down, New or Off list, as the Insider tab lists it. It is called KSEI's because the above-5% report IDX publishes is KSEI's record of securities accounts, where an ownership change is what the holder reported. Its trading day is its **KSEI day**, the one whose list first shows the change, up to three trading days after the trade. It names the brokers the holder moved through, and states no price, purpose or role. The tab takes its role from the holder's newest ownership change for the stock, a correction included, whenever it was published; without one, or where that one states no role, the move has none, whatever an older one states. A Transfer is none. An ownership change can account for a KSEI move only when the stock, the holder key and the shares agree, on a trading day from its transaction day to three trading days later; a move it accounts for has no row of its own. Nor has one that a report or a trade past what the matching reads could account for (ADR 0133). `src/domain/ksei-moves.ts` says which shares are compared, which trade has a move that several agree with, and what a **Replaced report** has. Shares or a day left unstated agree with none. A New or Off list one shows the side KSEI doesn't list as below 5%, and no net change. Where two holders of one name and percentage could each have made it, an Up or Down one shows no holding.
_Avoid_: KSEI report (a monthly file of the KSEI archive), KSEI filing, transaction (a move may be a gift or a repo)

**Insider net buying**:
The lots a stock's insiders bought less those they sold, in insider trades of the last 3 months and of the last year, for two groups apart, never summed: directors and commissioners who are people, and every other holder, a company a report marks as a director or commissioner and a holder whose role isn't stated among them. It stands above the Insider tab's list with its share of the listed shares, its net value, the lots bought and sold, and how many holders bought and sold. A trade falls in a period by its transaction day, or by the day its report was published when it has no usable date. Lots are adjusted for splits, unlike the list's. Its net value is that of the trades whose stated price a close near their day bears out, as a price per share or as the trade's total. It says what it left out, and how many of the stock's ownership changes aren't read yet. With the Insider tab filtered to a holder, it is that holder's alone, in place of the groups.
_Avoid_: Insider summary, insider flow; Net buyers (those are brokers); net change (a row's, between its shares before and after)

**Insider trade**:
A buy or sell an ownership change reports that insider net buying counts. A repo, share lending, a move of shares held as collateral, a restructuring other than a portfolio's, pay in shares, and a tender offer, rights issue, warrant, buyback, share dividend or conversion are none, told by the purpose as filed; nor is an other transaction, nor any of a report whose shares don't add up, or of a replaced report.
_Avoid_: Market trade (one may be negotiated off the market)

**Replaced report**:
A holder's report in an ownership change that a later one of the same holder and stock states again: a correction of it, or a report of the same transactions that isn't marked as a correction. The later one stands for it in insider net buying, and where KSEI moves are accounted for unless it accounts for none, and the Insider tab lists both. A report not marked as a correction, of the same transactions with other holdings, that starts from the holding the earlier one ends at is the holder's next, and doesn't replace it.
_Avoid_: Duplicate, superseded, revised (which a disclosure with an earlier revision is)

**Investor Tides**:
The page that shows, across every stock, the holders that moved in one period: above-5% holders against the trading day before (Daily), or ≥1% holders against the month before (Monthly). It leads with a tape of the last periods' tides, then lists the stocks by stock code with their holders' moves, beside the shown stocks' tides ranked and their largest holder moves, brokers, stake changes and crossings. A broker there counts the whole value of each move whose largest account change went through it. Each daily holder move names the brokers it went through.
_Avoid_: Holder moves (the page's former name; holder moves are its rows' changes), 5% holders page, block-holder feed

**Holder move**:
A holder's change against the period before: New, Up, Down, Transfer or Off list. An unchanged holder has none. A change across a split or reverse split counts in the new shares, so the split itself is none; while the split is held, the move goes by the holder's percentage and states no shares. Nor has an above-5% holder a move when something else, such as a stock dividend, only restated its shares. `src/domain/share-splits.ts` and `src/domain/holdings.ts` say which changes those are.
_Avoid_: Move (that is how a hot day turns cold), exit, entry

**Tide**:
A stock's net holder change in one period, in rupiah: the shares its holders gained or shed, valued at the stock's close on the period's trading day (a month's report date), with no earlier close standing in. From a split's ex-date until the lists count the new shares, on the second trading day after it, each old share counts as the new ones it became. Up and Down count their change. A crossing (a New or Off-list holder) counts only what surely crossed the report's threshold: a New holder's stake above it, an Off-list holder's last stake above it, since the report shows nothing under it; so a holder handing its stake to others nets out instead of showing as an inflow. A Transfer leaves it unchanged. A stock has no tide when it has no close that day, while such a split is a held corporate action, when a split leaves one of its moves without a share change, or when its only moves are Transfers. The market's tide for a period sums its stocks' in and out.
_Avoid_: Broker net flow (that is broker buying and selling), net flow, holder flow, net change

**Investor Harbor**:
The page that draws, around one stock, one holder or one custodian, who holds what: the stock's holders and each holder's other stocks, the holder's stocks and their other holders, or the above-5% holders holding through the custodian, with the custodians of above-5% holders' securities accounts: around a stock, only the accounts its own above-5% holders hold it in, never their other stocks' accounts, so a stock with no above-5% holder that day lists none. The side panel lists them under the holder whose accounts they hold, each with its shares there, and has no section of custodians of its own except around a custodian. Nominee and custody names are drawn like any holder, every stock included. Opened with no focus, it draws BBCA's, as the largest stock by market cap; until Dec 2026 a start page listed the day's above-5% holder moves and the stocks with the most ≥1% holders instead. It is drawn as of the latest trading day, with no picker for an earlier one, and a link naming another day opens the latest: the 5%-and-above band is that day's above-5% holders, and the 1%-to-5% band is the ≥1% holders under 5% of the newest above-1% month on or before it that are not already an above-5% holder of the stock; a ≥1% holder at 5% or more with no above-5% holder of its name that day stays in the 1%-to-5% band, drawn like any other holder of it. A holder that crossed 5% between the bands' periods moves Up into 5% or Down out of 5%, never Off list and New. Each other holding's holder move is against its own report's period before, and an above-5% holder of several blocks on either trading day moves as one holder: New, Up, Down or Transfer judged on its blocks and accounts summed on both days. The focus's earlier holders show faded as Off list. Around a stock it draws the ultimate beneficial owners of the stock's register report as of the day, the newest period's published by then, the last published of that period: a holder that is one is marked, and any other is a node of its own, neither a holder nor in a band. A toggle hides those nodes, the marks and their links, and the stocks drawn only for them, never the side panel's list. Their links, to the stock or to the holder they hold through, are no stake, and where the report's figure isn't the band's the side panel shows both. It lists the report's rows that name no single person, which the map doesn't draw, and says when there is no report by the day, its table is empty, or the newest couldn't be read. Around a holder it draws the stocks whose register report names them an ultimate beneficial owner too, apart from the stocks they hold, and around a stock its owners' other reported stocks, each by that stock's own report as of the day. A person who holds nothing has a map as an ultimate beneficial owner, which that toggle leaves whole. A one-word name is an ultimate beneficial owner within one stock alone. A repeat block listed under a name of another key is drawn, searched and focused as the holder it repeats. A custodian is one custodian across stocks by its broker code, or, without one, by its name matched as a holder's is. The map draws and filters one with a broker code as a Broker, and any other as a Custodian bank: "bank" covers every custodian without a code, as the report doesn't tell a bank from another. The side panel calls both Custodian, with the code of a Broker. Across stocks, and across the two reports, a holder is one holder when its name matches as a ≥1% holder's does, so two unrelated investors of one name show as one. A stake's value is its shares at its stock's close on the as-of day, from that built day's candle: of the 1%-to-5% band, a ≥1% holder's shares of the month at that day's close too. With no candle that day it has no value. After a split, a list dated before the second trading day after the ex-date still counts the old shares, so at a close of the ex-date or later each counts as the new ones it became, the day's list and the month's each by its own date; the shares shown stay as KSEI published them. While that split is a held corporate action the stake has no value, and the page says so. A click, a tap or Enter on a node selects it: the map rings it and draws its satellites, and the side panel shows its details in place of the focus's overview; Esc, or a click on the focus or on empty map, selects none. Only the details' "Center on" or a double-click on a node refocuses the map on it: a click no longer does.
_Avoid_: Holder map (its former name), investor map, ownership graph, network

**Control bar**:
What leads Investor Harbor's side panel around a stock: one bar of the stock's listed shares, split into the holders at 5% or more, each its own segment wherever its band puts it (past the first 100, the rest share one segment), then the rest of the 1%-to-5% band, then Under 1%, or Not broken down below 5% when no above-1% month is read. When the bands' stakes sum past 100%, as a day's and a month's reports overlap, it says so and draws them on a track of their sum, with nothing left over; the holder rows end in "Rest not known". Under the bar it names the largest holder and the ultimate beneficial owner it is held for, when the register report names one.
_Avoid_: Ownership bar, band bar, stat tiles

**Under 1%**:
The part of a stock's listed shares that no ≥1% holder holds: what the control bar shows after its ≥1% holders. The reports list no one in it, so it says nothing of who holds it.
_Avoid_: Public, free float (IDX defines it otherwise), retail

**Not broken down below 5%**:
The part of a stock's listed shares that no above-5% holder holds, when no above-1% month is read: what the control bar shows after its above-5% holders in place of Under 1%. It may hold ≥1% holders the month would list, so it is never called Under 1%.
_Avoid_: Under 1% (that needs the month), rest, others

**Holdings summary**:
What leads Investor Harbor's side panel around a holder or a custodian: around a holder, its total value held, how many stocks it holds and its largest stakes ranked by value; around a custodian, the above-5% holders holding through it, ranked by value.
_Avoid_: Portfolio, control bar (that is a stock's)

**Transfer**:
The holder move of an above-5% holder whose total shares are unchanged against the trading day before while shares left some of its securities accounts for accounts at a different broker or custodian: the same owner, held through someone else. It names the brokers the shares went from and to, and how many moved. Shares moved between accounts at one broker or custodian are no Transfer. A holder whose total changed is Up or Down, whatever moved between its accounts. Never Monthly: the above-1% report has no accounts.
_Avoid_: Shift, re-custody, Up or Down (the total did not change)

**Through**:
The broker codes of the securities accounts an above-5% holder moved through: those whose shares changed. One held at a bank or other custodian that is not an exchange member has no broker code and shows as Custodian, on Investor Harbor as a Custodian bank.
_Avoid_: Broker of record

**≥1% holder**:
One investor IDX lists as holding at least 1% of a stock's listed shares, scrip included, as of an above-1% report's data date. The report names each holder, sometimes on several rows; rows whose names match once case, punctuation, legal forms, titles, degrees and word order are ignored count as one holder, summed. A holder that leaves the list and later returns under a matching name is the same holder. A holder can still appear under an unrelated name from one month to the next, so a few look like one leaving and another arriving.
_Avoid_: Major holder, shareholder, ≥5% holder (scripless, of shares outstanding)

**Off list**:
A ≥1% holder listed in the month before and not in this one: it sold out or fell below 1%, which the report can't tell apart. Likewise an above-5% holder listed on the trading day before and not on this one, below 5%. A holder stays off list, since the period it left, until it returns.
_Avoid_: Exited, sold

**Above-5% holder**:
One investor IDX lists on a trading day's above-5% report as holding at least 5% of a stock's listed shares in scripless form, with the securities accounts its holding sits in. The report can leave an account out, so a holder's shares can be more than its listed securities accounts'. On a day such an account reappears, the report can print the trading day before as if the holder weren't listed, while that account's own figure for that day is filled. Until 19 Nov 2026 the report could list one investor once per name variant, each with the same accounts; the stock page shows those as one holder. From one trading day to the next a holder is the same when its name matches as a ≥1% holder's does, or when one name leaves and another arrives in the same stock with the same shares or a securities account in common. A holder that returns to the list under a matching name is the same holder. The stock page and Investor Tides never match it to a ≥1% holder; Investor Harbor does, by name.
_Avoid_: ≥5% holder (Holder size's band, grouped by investor type), daily ≥5% holder, major holder

**Securities account**:
An account an above-5% holder's shares sit in: a custodian and an account name, with the account's origin, domicile and scripless shares. One holder can hold through several.
_Avoid_: Account (that is a person's identity on the dashboard), sub-account

**Controller**:
A ≥1% holder IDX marks as a listed company's controller, or as an affiliate of the controller, from the company's own monthly report for the month before. Marked from Oct 2026 on. It is a mark on a holder, and Investor Harbor doesn't draw it: a person a register report names is a Ultimate beneficial owner, who may hold nothing.
_Avoid_: Ultimate beneficial owner, owner, insider, majority holder

**Ultimate beneficial owner**:
An individual controller a company names in its register report's table, with the holder it holds the stock through when it doesn't hold it directly. It is what the company itself reports, never a holding: an indirect row's percentage is the holder's it goes through. A row may name no single person, such as the public, a family, the state or a company. Every public text says "ultimate beneficial owner"; Investor Harbor's side panel also names the report it is from by its month and publish day.
_Avoid_: Reported beneficial owner, Beneficial owner, Controller, which is IDX's mark on a ≥1% holder; ultimate owner, UBO, holder

**Holding composition**:
The stock page's chart of the stock's KSEI holdings, one column per month from its first period end to its last, with a month KSEI has no data for marked: local against foreign, or one origin's KSEI investor types. Every share is of the whole origin, even with some types hidden. Its local/foreign split can differ from Shareholders composition's, which is IDX's.
_Avoid_: Ownership chart, holding history

**Stock search**:
The search in the Shell header, on every page, that opens a stock page. It offers the stocks parsed holdings have, code matches before issuer-name matches, and `/` focuses it, except while an Investor Harbor map is drawn, when `/` focuses the map's own search (ADR 0170). Bare `/stocks` opens the stock page this browser last opened.
_Avoid_: Code picker, which picks Market Ocean's code

**Command palette**:
The Shell's dialog that runs a command by name: open a page the account may view, open Account or sign out and, once something is typed, open a stock page from the stock search's list. Ctrl/⌘+K or the header's Commands button opens it; on Market Ocean, Ctrl/⌘+K stays with Market Ocean's own Go to code palette.
_Avoid_: Quick switcher, which reads as pages only

### Access

**Account**:
A person's identity on one stage of the dashboard: an email, a name, a role and its sign-in methods. Accounts don't carry from one stage to another.
_Avoid_: Profile, login

**Sign-in method**:
A way an account proves who it is: a password, or Google. One account can have both.
_Avoid_: Provider, linked account

**Verified account**:
An account whose email has been proven, by a link sent to it or by Google. Only a verified account sees market data.
_Avoid_: Confirmed account, activated account

**Session**:
One signed-in browser of an account, from sign-in until sign-out, expiry, revoke or ban.
_Avoid_: Login, token

**Sign-in gate**:
The check every page, the viewer socket and every recorded day load must pass: a session of a verified account that isn't suspended.
_Avoid_: Auth wall, login wall

**Feature**:
A part of the dashboard that access is decided for as a whole, such as Market Ocean (feature `market-live`) or the admin pages.
_Avoid_: Module, permission

**Access policy**:
The one set of rules that decides whether an account may take an action on a feature or on another account. Every check of access asks it.
_Avoid_: Permissions, ACL

**Member**:
The role every account starts with. A member sees every page except the admin pages.
_Avoid_: User (for the role), viewer (for the role)

**Admin**:
The role that manages other accounts: ban and unban, change role, end sessions, and impersonate members.
_Avoid_: Moderator, owner

**Config admin**:
A verified account whose email is on the configured admin list. It is an admin from the moment its email is on the list, even before its next sign-in stores the role. It can't be banned or demoted, have its sessions ended by another admin, change its email, or delete itself.
_Avoid_: Super admin, root

**Suspended account**:
An account an admin has banned. It can't sign in until an admin unbans it.
_Avoid_: Blocked account, disabled account

**Impersonation**:
An admin viewing the dashboard as one member, for a limited time, without being able to change that member's account.
_Avoid_: Act as, sudo

### Shell

**Shell**:
The frame around every page: sidebar, header, and mobile bottom bar. It reads no market data except the stock search's list of stocks.
