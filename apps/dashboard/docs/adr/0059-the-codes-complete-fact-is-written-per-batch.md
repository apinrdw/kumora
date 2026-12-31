# The codes-complete fact is written per batch

Each broker codes batch writes the codes-complete fact in its own transaction, so a woken object answers from one row. A batch never clears codes, so on a complete day a batch that doesn't raise N reads 1 row; otherwise it recounts, up to every chunk, about 1,500 rows on a busy day. The seal writes the fact with its sealed marker. A GET that says whether the codes are complete reads that from the fact alone and writes nothing (`row-budgets.workerd.test.ts`); a day without the fact is not complete.

Sites:

- `apps/dashboard/src/server/market-live/broker-codes.ts`

Source: apinrdw/kumora#554
