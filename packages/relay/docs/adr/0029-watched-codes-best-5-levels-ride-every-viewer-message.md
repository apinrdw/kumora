# Watched codes' best 5 levels ride every viewer message

Market Ocean's watchlist shows each watched code as a small order book, its best 5 levels a side, with each level's price, lots and frequency, and its previous close (spec apinrdw/kumora#908). The dashboard's ADR 0116 (`apps/dashboard/docs/adr/0116-a-delta-carries-whole-books-only-for-selected-codes.md`) keeps whole books in a delta to codes some viewer selected, since whole books were 86% of a viewer's bytes. So a snapshot and a delta gain a small field, `watchedBooks`: a watched book is a served book's best 5 levels a side and its previous close. A snapshot carries one for each of its Select's watchlist codes that has a book; a delta carries one for every code some viewer selected or watches whose served book changed in those levels or that close since the last delta, in the one message broadcast to every viewer, as the other fields are. The trading-day object takes them from the book it serves, so Stockbit's while it is live and Ajaib's fallback otherwise, and from the watched set it already keeps for Day states.

The cost grows with the codes watched across all viewers, not one viewer's: every viewer receives every watched code's changes. That is fine at waitlist scale, a few viewers with tens of codes each.

Rejected:

- Whole books for watched codes: the 20 levels a side and lot totals ADR 0116 took out, for watched books that show 5.
- Per-viewer deltas, each carrying only its own watchlist's books: the object encodes one delta per viewer instead of one for all, against the broadcast every other field relies on.
- Readings only: the book readings carry imbalance and lots per order but no levels, so the watchlist couldn't show each level's price, lots and frequency.

Undoing it means a viewer protocol bump and a watchlist without levels.

Sites:

- `packages/relay/src/order-book.ts`
- `packages/relay/src/envelope.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/components/market-live/watched-books-store.ts`

Source: apinrdw/kumora#910
