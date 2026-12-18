# The conditions check runs only while time can turn the conditions

While a viewer is connected, a trading-day object checks the market conditions every second, so a stale feed or a phase turn reaches the page without a frame. A pending check keeps the Durable Object from hibernating, so the check runs only while time alone can turn the conditions: in Streaming hours, or while a feed's lag is still inside its 10 s window. A check that finds neither stops, and stores a conditions wake (ADR 0122) for the next instant time can turn them: 08:40 WIB on a trading day before Streaming hours, midnight WIB otherwise. At that wake the check starts again for the viewers still connected. Each ingest message also starts it, since a trade's lag can turn the conditions for its window.

Outside those times nothing the check reads turns by time alone. Every phase turn falls between 08:45 and 16:15. Silence counts only in stretches that expect trades, so a feed can't go stale off-hours. An indicative price is served only while its auction runs, and a relay going offline sends its own delta. Midnight is a wake because a date's phase can change there (closed to holiday), and the object's viewers are closed at the delta after their day ends.

Rejected:

- An alarm only at 08:40 for the object's own date: a page still open on the object past midnight would miss the closed-to-holiday turn and its close.
- A longer check interval off-hours: any pending timer still keeps the object awake.

Undoing it means the object can't hibernate while a page is open, and an open tab bills Durable Object duration all night and all weekend.

Sites:

- `apps/dashboard/src/server/market-live/market-conditions.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#1010
