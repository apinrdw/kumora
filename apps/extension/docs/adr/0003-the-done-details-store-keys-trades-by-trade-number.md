# The Done Details store keys trades by trade number

The Done Details store keys the tape walk's trades, unkeyed ones too, and the matched trades by trade number as a number, so they read back in trade order. A database of an older version is dropped whole rather than migrated, whatever that version: it holds one day's walk and nothing else, and that day's order numbers come from Stockbit's walk instead. Version 5's upgrade from 4, which kept the day's trades, went once Production took no relay old enough to open the store at version 4.

Sites:

- `apps/extension/src/worker/broker-codes/done-details-store.ts`

Source: apinrdw/kumora#632
