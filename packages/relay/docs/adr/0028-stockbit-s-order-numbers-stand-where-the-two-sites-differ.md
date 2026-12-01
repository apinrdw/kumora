# Stockbit's order numbers stand where the two sites differ

Stockbit's rows carry the trade number, so each of its order numbers is named for its trade. Ajaib's Done Details rows don't, and the extension infers the trade (apps/extension ADR 0026). Where the two sites differ on a trade, the trading-day object keeps Stockbit's, whichever site's row lands first, and no later Ajaib row undoes it. The record's source byte is then `C`. Until this, Ajaib's stood (ADR 0005 as first written) and the record read `D`, Stockbit's copy being dropped; a `D` record stays readable, and the next Stockbit row of its trade makes it `B` or `C`. A dashboard from before this can't read a `C` record: a batch on its trade fails there, so this rolls forward, not back.

`differences` in the status counts both, and `corrected` the ones that keep Stockbit's, which decodes as 0 from a status or a stored fact without it. Every `C` counts under Stockbit. The extension's card keeps its warning on a day with any difference, corrected or not, so a new fault in the Done Details pairing shows.

The 456 differences of 2026-11-23 to 2026-11-30 came from pairing: on 2026-11-23 to 2026-11-27, 419 of 425 read in full were tied regular-board trades under the old sort by order number, and all 31 of 2026-11-30 were negotiated-board odd lots paired without their lots. Stockbit's copies of them were not kept. Read again from Stockbit on 2026-12-01, 454 of them still differed (two of 2026-11-23 weren't found), and in each tie both sites held the same order numbers, given to different trades. On 2026-11-30 Stockbit's fit the order of the agreed trades around them (5 out of order against Ajaib's 213 in the largest burst, 0 against 20 in the next). On the other days they fit what the old sort could not give: one aggressor's fills at one price, among trades both sites agree on and nothing ties, fall out of passive order number 299 times in 32,230, which a sort never allows.

Sites:

- `apps/dashboard/src/server/market-live/broker-codes.ts`
- `packages/relay/src/broker-codes.ts`

Source: none
