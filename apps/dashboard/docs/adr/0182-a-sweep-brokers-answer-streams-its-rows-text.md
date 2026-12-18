# A sweep brokers answer streams its rows' text

A `sweep_brokers` row holds its sweeps in the answer's own encoding, so the answer joins the rows' text a minute at a time and never decodes it. The move to R2 gzips each answer as it streams and holds only the gzipped bytes.

The busiest code Production recorded, PRDL on 2026-07-16, has 69,968 whole sweeps: 18 MB of JSON that takes about 100 MB of heap once decoded. The answer used to decode every row and encode them all again, which outgrew the 128 MB isolate, and the day's move with it.

So a change to the answer's encoding of a sweep is a change to the stored rows' shape, and needs a new `SWEEP_BROKERS_SHAPE` (ADR-0081) even when old rows would still decode.

Sites:

- `apps/dashboard/src/server/market-live/recorded-answers.ts`
- `apps/dashboard/src/server/market-live/sweep-brokers.ts`

Source: none
