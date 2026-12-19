# A stake is valued at the as-of day's close, and no other

Investor Harbor shows what a stake is worth: its shares at its stock's close on the as-of day, from the broker totals' candle of that day, and only of a built day. A stock with no candle that day (untraded, suspended, or the day not built) has no value: no other day's close and no KSEI month-end close stands in. The side panel can then name one day for every value it shows, a holder's total leaves out the stocks with no value and says how many, and a reader never compares two stakes of two days' prices under one date. The shares may be older: a stake of the 1%-to-5% band is the month's. The last close would put a value on a stock long suspended, and KSEI's closes come once a month. The owner decided it on 29 Nov 2026 (apinrdw/kumora#790). Investor Tides values each period's moves the same way, at the close of the period's trading day (a month's report date), and a stock without one has no tide (2 Dec 2026).

Undoing it means a close that carries its own day through the read, a label of that day wherever a value or a total shows, and a total that says what days it sums.

Sites:

- `apps/dashboard/src/components/investor-harbor/control-bar.tsx`
- `apps/dashboard/src/components/investor-harbor/holdings-summary.tsx`
- `apps/dashboard/src/components/investor-harbor/side-panel.tsx`
- `apps/dashboard/src/lib/investor-harbor.ts`
- `apps/dashboard/src/lib/investor-harbor-graph.ts`
- `apps/dashboard/src/lib/investor-harbor-summary.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-closes.ts`
- `apps/dashboard/src/server/holdings/investor-tides.ts`

Source: apinrdw/kumora#790, apinrdw/kumora#796
