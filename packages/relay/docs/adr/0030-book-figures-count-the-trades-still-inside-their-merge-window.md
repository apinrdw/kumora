# Book figures count the trades still inside their merge window

Market Ocean's books show each watched code's and the selected code's VWAP and Net flow (spec apinrdw/kumora#974). The selected code's VWAP must equal the footprint chart's VWAP line at every minute, and Net flow must equal the sum of the day's minute candles' buy value minus sell value. Watched codes get no candles, so the trading-day object sends each code's regular-board totals: value, volume, buy value and sell value, its book figures. A snapshot carries those of its Select's codes; a delta carries every code some viewer selected or watches whose figures differ from those last sent, in the one broadcast message, as watched books do (ADR 0029).

The bubble book's day sums already held these totals, but only over settled trades: a trade joins them once its 5 s merge window closes (`apps/dashboard/docs/adr/0062-a-trade-s-part-in-its-candle-stays-open-for-5-s.md`). Every candle a viewer is sent includes the trades still inside that window, and the footprint chart draws its VWAP from them, so settled sums would lag the chart by up to 5 s, and a book could show another VWAP than the line beside it. Book figures are the settled sums plus the open trades' own figures, so they equal the sums of the candles the viewer holds at every delta, and the two agree whichever message the page reads. A settle moves a trade from one part to the other and leaves the figures unchanged, so a delta sends them only when a candle changed, or when their volume baseline moved (`packages/relay/docs/adr/0031-today-s-object-keeps-every-code-s-volume-baseline.md`). A trade's side can still change inside its window; the figures follow it there as the candle does, and once it settles, they equal the sums of the settled candles. So can its board: when a merge moves a code's last regular-board trade to another board, the code has no figures, and the delta names it in `droppedBookFigures` so every page drops its copy, as a fresh snapshot carries none.

The books compute VWAP (value ÷ volume in shares) and Net flow (buy value − sell value) from the figures on the page, so a later figure, such as RVOL's today volume, is one more field on the same struct.

Rejected:

- Settled sums only: they lag the footprint chart's VWAP by up to 5 s.
- VWAP and Net flow computed on the server: the page needs the totals anyway to show the Net flow meter's buy share, and a ratio sent rounded could disagree with the chart's.
- The selected code's figures computed from the page's candles and only watched codes' from the server: two sources for one figure.

Undoing it means a viewer protocol bump and books that lag the chart.

Sites:

- `packages/relay/src/book-figures.ts`
- `packages/relay/src/envelope.ts`
- `apps/dashboard/src/lib/recorded-day.ts`
- `apps/dashboard/src/server/market-live/candles.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#977
