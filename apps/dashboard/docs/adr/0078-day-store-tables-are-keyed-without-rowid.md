# Day store tables are keyed WITHOUT ROWID

The day store's tables, other than the trades, are keyed `WITHOUT ROWID`, so a write costs one row and no index row, and a read by the key's start scans no other rows; the trades are the tape's (`tape-chunks.ts`). Their rows are replaced at most once a minute, the Order queue snapshots' excepted. The sweep brokers table is keyed by (code, minute) like the footprint rows: its answer reads one code's rows, and a recompute replaces each touched minute's rows by key without scanning the table. Its `sweeps` column stays declared TEXT, as every day's table was made, and SQLite keeps a row's gzipped BLOB as it is.

Each page of an Order queue a viewer's fetch brings is one insert as it comes up, keyed by (code, price, snapshot, page index), and is never replaced. These writes are bounded by the Stockbit pacer every fetch goes through and by the 200 pages a level holds (ADR 0178): a full level's new snapshot first deletes another one's pages, 10 at most.

Sites:

- `apps/dashboard/src/server/market-live/day-store.ts`
- `apps/dashboard/src/server/market-live/order-queue-snapshots.ts`
- `apps/dashboard/src/server/market-live/sweep-brokers.ts`

Source: apinrdw/kumora#138, apinrdw/kumora#993
