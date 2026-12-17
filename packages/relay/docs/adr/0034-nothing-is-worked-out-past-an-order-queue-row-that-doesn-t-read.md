# Nothing is worked out past an Order queue row that doesn't read

The trading day decodes each row of Stockbit's Order queue page alone (spec apinrdw/kumora#988), and a row with a field it can't read (a status Stockbit added, say) is left out rather than shown wrong. What comes after that row still depends on it: the next page starts after the last row Stockbit sent, and an order's Queue lot counts the open lots of the open and partly matched orders ahead of it on its side and board. Worked out from the orders that did read, paging ends early or starts again from an earlier order, and a Queue lot comes out too low.

So a row left out is counted, and nothing is worked out as if it weren't there:

- The answer's `unread` says how many rows were left out, and the page says so to the viewer.
- A page's `next` cursor is the order number of the last row Stockbit sent, read alone, whether the rest of that row read or not. A page that says more follow but whose last order number doesn't read can't be gone on from: it is refused (502), not answered as the last one. The day store's `last` column holds the same cursor, so a page joins the snapshot it continues.
- The answer's `readThrough` is the queue number of the last order before the first row left out. An order past it shows its Queue lot as unknown ("—"), whatever its side and board, and sorts last by Queue lot. It is found from the row's place, since the relay asks for the level in queue order, so it holds when the row's own queue number doesn't read either. With `unread` and no `readThrough`, no order comes before that row, and every Queue lot is unknown. Joining pages, live in the browser or recorded on the day, goes through one function (`joinOrderQueuePage` in `packages/relay`): the level's first row left out decides, and when it opens a page, the last order of the pages before it is the one `readThrough` names.

All of it rests on what the relay asks Stockbit for (`wholeLevel` in `apps/extension`): every side, board and status at the price, sorted by queue ascending. A query that filters or sorts otherwise makes Queue lots too low and `readThrough` meaningless, on the live page and in every snapshot recorded from it.

Rejected:

- Keeping a left-out row's side, board, status, open lots and queue number for the sum when those read: a second, partial kind of order in the answer and the stored format, and the unknown case is still needed for when one of them doesn't read.
- Stockbit's own `queue_lot` field: the spec defines Queue lot as worked out over the whole level.
- Refusing a whole page over one row: up to 99 good orders lost to the viewer and to the record.

Undoing it means Queue lots and paging that can be silently wrong when Stockbit changes a field, and recorded snapshots that no longer say where their orders stop being whole.

Sites:

- `packages/relay/src/order-queue.ts`
- `apps/dashboard/src/server/market-live/order-queue.ts`
- `apps/dashboard/src/server/market-live/order-queue-snapshots.ts`
- `apps/dashboard/src/components/order-queue/order-queue-pages.tsx`
- `apps/dashboard/src/components/order-queue/order-queue-view.ts`
- `apps/extension/src/worker/order-queue.ts`

Source: apinrdw/kumora#988
