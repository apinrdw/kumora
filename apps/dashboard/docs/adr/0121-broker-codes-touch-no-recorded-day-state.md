# Broker codes touch no recorded day state but an Ajaib trade's board

Broker codes arrive after a day's trades, and must not disturb what the day recorded. On a day the relay recorded, and on any sealed day, broker codes touch no recorded day state: no flush, seal or index row. The one exception is the board of a trade only Ajaib supplied, which Stockbit's walk corrects (ADR 0206). A walk day before its seal takes their fields as its tape (`walkTapeOf`), and the batch that makes it buildable arms its seal (`walkSealDue`).

Sites:

- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#244, apinrdw/kumora#437
