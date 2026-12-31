# On-demand fetches ride the ingest socket with a request id

A viewer's Order queue (spec apinrdw/kumora#988) is one page of Stockbit's `GET /order-trade/order-queue`, which only the relay can call: it needs the Stockbit tab's sign-in. The viewer asks the trading day over plain HTTP, on the recorded-day path (`/market-live/days/{date}/order-queue/{code}?price=`), and the day needs the relay to fetch for it while the viewer waits.

So the day sends an `OrderQueueRequest` down one ready ingest socket, the newest (an older one may be a relay gone quiet without closing), carrying a request id it makes (a UUID), the code, the price and an optional cursor. It holds the viewer's GET open until an `OrderQueuePage` with the same id comes up, or until 8 seconds pass (504; `ORDER_QUEUE_WAIT` in `packages/relay`). The page carries Stockbit's HTTP status and raw body; the day decodes it, as it decodes backfill pages, and answers `private, no-store`. A page whose id no request waits for is ignored. A refusal, a body that isn't a page, or no answer from the tab (status 0, sent at once so the viewer doesn't wait out the timeout) answers 502. With no ready ingest socket, or Stockbit's feed unavailable, the day answers at once that Stockbit isn't connected, with since when its feed has been down, from the down stretches the day stores (`feed-health.ts`). The relay fetches through the Stockbit pacer at its own priority, `order-queue`, ahead of backfill and walks but for one turn: after two Order queue calls in a row, a backfill call that waits goes next. So the live feed's own calls (the key its socket needs, the gaps in the tape, the corporate action lists) keep a share of the site's pace, and a viewer's page waits one turn more at most between two others. Walks get no such turn and take what is left. The relay never renews the sign-in for it. The relay gives a request the same 8 seconds from when it comes, its wait in the pacer included: one still queued then (a throttle stops the site for minutes) leaves the pacer without calling Stockbit, since nobody waits for its page, and stale clicks would otherwise run ahead of fresh ones and backfill.

The day asks in its turn (ADR 0110 in `apps/dashboard`) and waits for the page outside it, since the page comes up through the turn.

The new ingest messages are ingest protocol 2; the dashboard still takes protocol 1, whose relay drops the request it can't decode, and the viewer times out. The viewer socket is untouched.

Rejected:

- The viewer socket carrying the request and the answer: an Order queue belongs to one viewer, not the delta every viewer gets, and it would change the viewer protocol.
- The extension calling the dashboard back over HTTP: the relay holds no route to answer, and a second channel needs its own token check.
- Sending the request down every ready socket: two relays would fetch the same page twice against one Stockbit pacer each.

Undoing it means another way for the Worker to reach the Stockbit tab, and every on-demand fetch built on this would move with it.

Sites:

- `apps/dashboard/src/server/market-live/order-queue.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/extension/src/worker/order-queue.ts`
- `apps/extension/src/worker/pacer.ts`
- `packages/relay/src/envelope.ts`
- `packages/relay/src/order-queue.ts`

Source: apinrdw/kumora#989
