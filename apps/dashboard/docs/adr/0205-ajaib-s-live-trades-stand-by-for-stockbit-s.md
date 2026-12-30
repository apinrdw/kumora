# Ajaib's live trades stand by for Stockbit's

Ajaib's live trades name no board, so a negotiated one that Stockbit never sent counts as regular (ADR 0204 catches only the oversized). Ajaib can't be turned off: on 2026-12-29 it alone supplied about 261,000 trades. So a trade only Ajaib has sent is held out of the day, in the object's memory, and Ajaib's trades enter only once they have run 5 s ahead of the highest trade number Stockbit sent, with no trade from Stockbit meanwhile. From then they enter at once, and the page reads BACKUP, until Stockbit's next trade. Trades already in stay.

The switch follows Stockbit's trades, not its freshness: any Stockbit frame is a sign of life, so the feed can read live while no trade arrives. Only a number past Stockbit's highest counts, since Ajaib's copy of an older trade may just be late.

While Stockbit sends, a number it skipped is still a gap though Ajaib sent it: Stockbit's REST tape, which names the board, is asked for it, and if it lacks it the trade stays missing. Ajaib's REST backfill is gone for the same reason, and the object takes no row of the Ajaib pages an older relay still sends.

A restarted object forgets the held trades and waits 5 s again; the numbers it lost are gaps. At most 40,000 trades are held.

Sites:

- `apps/dashboard/src/server/market-live/standby.ts`
- `apps/dashboard/src/server/market-live/backfill-page.ts`
- `apps/dashboard/src/components/market-live/market-conditions.tsx`
- `apps/extension/src/worker/backfill.ts`

Source: apinrdw/kumora#1222
