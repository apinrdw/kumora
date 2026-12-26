# Corporate actions adjust on read, to today's basis

A split, reverse split or rights issue breaks the Broker inventory chart's days apart: candles before the ex-date sit on another share basis, and a split also changes what a lot of net inventory means. Rewriting broker totals or day closes when an action lands would lose what the exchange recorded and need a rebuild every time an action arrives late or is corrected. So stored broker totals and day closes stay raw, and each read of a range multiplies every day before an applied action's ex-date by its adjustment factor: prices and Avg buy and Avg sell always, lots only for a split or reverse split. Rupiah value and Freq never change. The basis is today's, not the range's newest day's, so a day reads the same in every range and matches Stockbit's charts. A rights issue leaves lots alone because no holder's shares change on its ex-date. The read adjusts candles and lots itself, and carries per day the product of the later rights issues' factors, which the browser multiplies a row's raw value by only where an average divides it, so every value sum stays raw. The actions sit in ArchiveDb's `corporate_action` table (`archive-migrations/0016_corporate_actions.sql`), which nothing rebuilds. Insider net buying adjusts the same way: a transaction's lots from before a split's or reverse split's ex-date are divided by its factor when the Insider tab is read, while the tab's list is never adjusted. The listed shares its lots are a % of are adjusted for a split since their month. A trade's value stays as filed, and its price is checked against a raw candle of its own side of a split. Undoing this means rebuilding stored history on an adjusted basis and giving up the raw day close Market Summary relies on.

Sites:

- `apps/dashboard/src/server/broker-totals/inventory.ts`
- `apps/dashboard/src/lib/broker-inventory.ts`
- `apps/dashboard/src/domain/net-buying.ts`
- `apps/dashboard/src/domain/trade-value.ts`

Source: apinrdw/kumora#1113, apinrdw/kumora#1114, apinrdw/kumora#1167, apinrdw/kumora#1168
