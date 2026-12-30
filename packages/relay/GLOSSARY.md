# Relay

What the relay extension and the dashboard Worker must agree on: the IDX trading schedule, the ingest envelope, and the viewer protocol's version. Words from `apps/dashboard/GLOSSARY.md`: **relay**, **feed**, **market phase**, **trade number**, **stock code**, **recorded day**, **Day state**, **VWAP**, **Net flow**, **Relative volume**, **Volume baseline**, **Order queue**, **Queue lot**, **Replay cursor**, **Cold day**, **Move**.

## Language

### Schedule

**Trading day**:
A WIB calendar date the exchange trades on: Monday to Friday, except the year's holidays. Every date belongs to one baked year; a date in a year with no entry fails rather than guessing.
_Avoid_: business day, market day

**Holiday**:
A weekday the exchange does not trade, from IDX's yearly announcement. 31 December is always one.
_Avoid_: day off

**Expects trades**:
Whether a stretch of the trading day should print running trades: session 1, session 2, post-trading, and the minute each auction matches in (08:58 and 16:00). A quiet feed in any other stretch is still live.
_Avoid_: active, open

**Streaming hours**:
08:40–16:35 WIB on a trading day, breaks included: when the relay holds its broker sockets open.
_Avoid_: market hours

**Seal**:
17:00 WIB on a trading day, when the day becomes a recorded day and stops changing.
_Avoid_: close, finalize

### Ingest

**Ingest envelope**:
One message from the relay to the dashboard: the feed, the connection, when it was received, and the feed's raw frames, unparsed. An Ajaib envelope also names the stream its frames came from, the trade tape or an on-demand stream; only the tape's frames are signs of life. A connection's buffered frames go up before its `closed` status; its other statuses go up at once, ahead of frames still batched. Also the ingest token, the daily stock code list, each corporate-action reply, and feed status events travel as envelopes. The token is the socket's first envelope, due within 10 s of the socket opening; the dashboard closes a socket still without it with `4408`, which the relay treats as a dropped socket.
_Avoid_: packet, batch

**Connection**:
One of the two sockets, A or B, the relay holds to one feed.
_Avoid_: socket (for the label), tab

**Raw frame**:
One websocket message exactly as the broker sent it: Stockbit protobuf bytes or Ajaib JSON text. Only the dashboard Worker decodes it.
_Avoid_: tick, event

**Feed status event**:
The relay's report that a connection opened, closed, or answered a ping. A ping reply counts as a sign of life.
_Avoid_: heartbeat

**Backfill request**:
The dashboard asking the relay to fetch a range of trade numbers it missed.
_Avoid_: replay, resync

**On-demand codes**:
The stock codes the relay keeps subscribed on Ajaib: every code a viewer has selected or in a watchlist.
_Avoid_: subscriptions

**Protocol version**:
The number an ingest envelope or a viewer message carries. The dashboard accepts the current and the previous ingest version, and only the current viewer version; a mismatch closes the socket with `4426`.
_Avoid_: schema version, API version

### Viewer

**Selection**:
The page's `Select` message: its selected stock code and watchlist. Sent on every connect and every change; the trading-day Durable Object answers each with one snapshot, in the order a socket sent them, so the page knows which selection a snapshot answers. The object reads a viewer message only up to 200,000 UTF-16 units, which the largest `Select` fits, and closes a longer one with `1011` unread.
_Avoid_: subscribe

**Snapshot**:
What a viewer starts from after each selection: the instant the trading-day Durable Object sent it, the selected code the `Select` named, the 200 newest running trades ascending by trade number, the day's sweep alerts with a trade among those, the selected code's candles, footprints and order book, the selected and watchlist codes' Day states, book figures and indicative prices, the market conditions, every code's latest book readings and scanner figures, every code's Volume baseline at the current minute, the day's newest book events of every code, and the selected code's newest 2,500 book events of the day. The chart and the order book take only a snapshot of their own code, since one answering an earlier selection can arrive after the page moved on.
_Avoid_: initial state

**Delta**:
What changed in the trading-day Durable Object in the last ~250 ms, sent as one message to every viewer that has a snapshot. It carries the instant the object sent it, the running trades that arrived or changed in more than the feeds that saw them, ascending by trade number, where a late trade can sort below trades the viewer already holds. Everything else it carries whole, and the page replaces its own copy: every candle that changed, of any code; the footprint of each changed minute, for the codes some viewer selected; the sweeps of each minute a trade regrouped, for the codes some viewer selected or watches; for any code, a footprint with no cells for each minute its last regular-board trade left; every order book that changed of a code some viewer selected, and the readings of every code whose book changed, whatever each viewer selected; the scanner figures of each code with readings whose figures changed since viewers were last sent them; every indicative price that changed; the changed Day states and book figures of the selected and watchlist codes; every code's Volume baseline at the current minute, once a minute; and the market conditions when they changed. It also names the sweep alerts decided since the last delta and the book events found since it, of any code.
_Avoid_: update, patch

**Book figures**:
A stock code's regular-board value, volume, buy-aggressor value and sell-aggressor value for the trading day so far, summed over every trade its candles hold, those still inside their merge window included, so they equal the sums of the candles a viewer holds, and, when the code has one, its volume baseline at the minute they were sent. The books read VWAP, Net flow and Relative volume from them. An index, or a code with no regular-board trade, has none: before its first one, or after a merge moved its only ones to another board.
_Avoid_: day sums (the bubbles' settled totals), Day state (Stockbit's figures)
