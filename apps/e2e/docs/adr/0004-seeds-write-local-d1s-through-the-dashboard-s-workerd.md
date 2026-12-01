# Seeds write local D1s through the dashboard's workerd

A seed sends its statements over the dashboard workerd's debug port to its `d1` service, so the file has one writer. The local D1 runs each query, reads too, in a transaction that ends by writing a bookmark (`getCurrentBookmark`), and workerd sets no busy timeout. So a seed writing the file from the test process failed a page's read with SQLITE_BUSY while it held the lock, and with SQLITE_BUSY_SNAPSHOT when it committed between that read and its bookmark: a 500, "Failed to get session commit token". No timeout or shorter seed transaction on the test's side prevents the second. Seeding in a loop beside 150 loads of the Shareholding admin page answered 113 of them 500; through workerd, none.

Considered: a shorter seed transaction (`synchronous=OFF`), which still failed 90 of 2,000 reads on a bare workerd, 153 of 158 failures there being SQLITE_BUSY_SNAPSHOT; a Worker of the e2e suite's own with the D1s bound, which would be a second process on the same files.

The debug port's address comes from Alchemy's dev registry, so the e2e dev servers get an `XDG_STATE_HOME` of their checkout's own: the default registry is the machine's, where parallel checkouts' runs share one entry. Both are workerd and Alchemy internals, to check when either is bumped.

Sites:

- `apps/e2e/support/local-d1.ts`
- `apps/e2e/support/dashboard-d1.ts`

Source: apinrdw/kumora#824
