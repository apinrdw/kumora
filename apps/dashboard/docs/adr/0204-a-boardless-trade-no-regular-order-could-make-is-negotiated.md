# A boardless trade no regular order could make is negotiated

Ajaib's live trades name no board, so they were all read as regular. While Stockbit sent no trades on 2026-12-29, a negotiated VKTR block of 21,250,000 lots entered the candles and moved the VWAP, POC and CVD. A boardless trade of more than 50,000 lots, the most a regular order may hold, or not of whole lots is now read as negotiated. Stockbit's copy still sets the board whenever it arrives.

The rule never took a regular trade for a negotiated one among 78,605 regular trades of three 10-minute windows whose boards Stockbit gave (8, 15 and 18 December 2026). It misses a negotiated trade of an ordinary size: all 762 of the 8 December window.

Considered: turning Ajaib's live feed off. It alone supplied about 261,000 trades that day, from 13:30 to 15:35, which would have been lost.

Sites:

- `apps/dashboard/src/server/market-live/ajaib.ts`

Source: owner's report, 2026-12-29
