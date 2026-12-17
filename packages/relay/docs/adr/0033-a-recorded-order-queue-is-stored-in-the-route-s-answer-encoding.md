# A recorded Order queue is stored in the route's answer encoding

A trading day records each Order queue page a viewer fetched (ADR 0178 in `apps/dashboard`), and its move to the archive keeps each level's snapshots as one R2 object. Both store the route's own answer in its JSON encoding (`OrderQueueAnswer`, `encodeOrderQueueAnswer` in `packages/relay`): each row of the day store's `order_queue_snapshot_pages` table holds one page as the live route answered it, an answer tagged `Fetched`, and each line of a level's archive object holds one snapshot, all its pages joined, an answer tagged `Recorded`. A field the answer gains (the market-open flag, a broker code) is then recorded with no migration and no second format to keep in step with the route.

So the answer's shape is a stored format, not just a wire format. A new optional field reads on every row and object already stored. Any other change (a field renamed, removed, retyped or made required, a tag renamed) breaks the days already recorded: it needs a cold-day answers version bump or a read that converts (ADR 0066 in `apps/dashboard`), and a read of the day store's rows that converts, since that table has no version.

`hasNextPage`, a required field, was removed in favour of `next` (ADR 0034) with neither. That is safe for two reasons. The decoder ignores a key the answer no longer has, so a page stored with `hasNextPage` still reads, and no recorded answer ever said it: a snapshot's pages are joined whether more followed or not. And no released day holds the table: it ships first with the release that already has `next`, so only preview stages ever stored the old shape. Once a released day holds it, the rule above applies.

Rejected:

- A storage format of its own, mapped to and from the answer: a second shape to keep in step for every field, for no reader but the route.

Undoing it means a storage format for recorded Order queues, and a conversion of every day store row and archived level already written in this one.

Sites:

- `packages/relay/src/order-queue.ts`
- `apps/dashboard/src/server/market-live/order-queue-snapshots.ts`
- `apps/dashboard/src/server/market-live/cold-days.ts`

Source: apinrdw/kumora#993, apinrdw/kumora#994
