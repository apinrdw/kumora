# A day records only the Order queues viewers fetch

Stockbit serves an Order queue for the current session only (spec apinrdw/kumora#988), so a recorded day can show one only if the day kept it. Kumora fetches an Order queue only when a viewer clicks a level, through the relay and the Stockbit pacer (ADR 0032 in `packages/relay`), and the day records only those pages: a page that answers a viewer's GET is stored in the day store in the day's turn, as the page comes up and within the limits below, and nothing else is fetched to fill the record.

A first page starts a snapshot, keyed by its fetch time, unless one already started at that time. A page loaded by scrolling joins only after a snapshot's last page: the newest snapshot whose last page named the cursor it continues as its next page's (the last row Stockbit sent on it, read or not: ADR 0034 in `packages/relay`), even past another viewer's Refresh. Viewers paging one level at once send pages duplicated, interleaved and out of order, so a snapshot's pages are numbered in the order they joined, and a page is never replaced: a page that continues a page some other page already continued, or a page not recorded, answers its viewer but is left out, since joining would splice two different reads of the level into one. A refused page records nothing, and so does a page asked before the day's seal that comes up after it: it answers its viewer as refused, so a sealed day's answers never change.

The record is bounded, since the day's replay, its move and the archive's read each hold a level whole on a Worker: a snapshot keeps its first 10 pages (1,000 orders), and a page past them answers its viewer but isn't recorded; a level keeps 20 snapshots, the first fetches of the day and the latest: a full level's new snapshot replaces the latest when it is newer, the last of the first fetches when it is older than that one, and is left out otherwise, so the level keeps the same snapshots whatever order their first pages come in (two ingest sockets during a relay's replacement bring them out of order). A page holds at most 100 orders (`ORDER_QUEUE_PAGE_SIZE` in `packages/relay`), the size the relay asks Stockbit for, and the day refuses a longer one, so a full level is 20,000 orders, about 3 MB as JSON. Each page is stored as its decoded answer in JSON (ADR 0033 in `packages/relay`), so a field the answer gains (the market-open flag, a broker code) is recorded without a migration per field, in one table keyed by code, price, snapshot and the page's place in it (`page_index`), `WITHOUT ROWID` (ADR 0078). Asked with a replay time, the same route answers the level's latest snapshot at or before it, every page of it, with when the next snapshot was fetched, or "Not recorded"; a replay at the close reads the day's latest, so a level fetched after the close is seen there. A sealed day's answer is immutable, as its recorded-day path's are.

The day's move to the archive takes each level's snapshots as one object, one snapshot a line, since an answer differs at every replay time and cannot be stored per time. The archive answers a replay time from them through the same rule as the day (`snapshotAt`), so a cold day answers what its hot day did; a level with no object is "Not recorded" at every time, as is every level of a day that moved before snapshots did.

So a recorded day holds only the levels someone looked at, at the times they looked. A level nobody fetched that day is "Not recorded", never an empty queue.

Rejected:

- Collecting Order queues on a timer (best levels, every watched code): it spends the shared Stockbit pacer that backfill and walks need, and a throttle there pauses all of them.
- Recording Stockbit's `order_queue` websocket push: out of the spec's scope, and a push stream per level is a storage cost no viewer asked for.
- Storing each order as its own row: every new field would need a migration, and a snapshot is always read whole.

Undoing it means a collector that fetches Order queues no viewer asked for, with its own pacing and storage budget, and replays that can no longer say a level was not recorded.

Sites:

- `apps/dashboard/src/server/market-live/order-queue.ts`
- `apps/dashboard/src/server/market-live/order-queue-snapshots.ts`
- `apps/dashboard/src/components/order-queue/recorded-order-queue.tsx`
- `apps/dashboard/src/server/market-live/cold-days.ts`
- `packages/relay/src/order-queue.ts`

Source: apinrdw/kumora#993, apinrdw/kumora#994
