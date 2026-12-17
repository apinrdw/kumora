# A socket's nth snapshot answers its nth Select

The trading-day object sends a watched code's sweeps only from the moment it read the Select that names the code (the dashboard's ADR 0064, `apps/dashboard/docs/adr/0064-a-changed-minute-s-sweeps-go-out-whole.md`). Watchlist sweeps has to know that moment for each code: a day load read before it can miss sweeps that no delta carries. A snapshot names its Select's selected code, never the watchlist. So the two ends rely on order. The object reads a socket's Selects one at a time, in the order sent, and answers each with exactly one snapshot or closes the socket; it sends no snapshot unasked. The page keeps each socket's Selects not yet answered, oldest first, and hands each snapshot on with the oldest (`Answered`). The Watchlist sweeps store takes a code as the object's from a snapshot whose Select names it, and loads the code's day again then.

Rejected:

- Naming the watchlist, or a Select's number, in the snapshot: a viewer protocol bump for what order already gives, and a watchlist of up to 10,000 codes sent back in every snapshot.
- Loading every watched code's day again on every snapshot, which needs no tie: one GET per watched code per code click.
- Taking any snapshot as covering every watched code, as Watchlist sweeps first did: a snapshot answering an earlier Select arrives after a code joins the watchlist, the code's day is read before the object hears of it, and its sweeps until then never reach the page (the review of apinrdw/kumora#1007).

Undoing it, by a snapshot the object sends unasked or one snapshot for two Selects, ties the page's snapshots to the wrong Selects; the page then needs the watchlist or a number in the snapshot.

Sites:

- `packages/client/src/market-live-socket.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/components/market-live/watchlist-sweeps-store.ts`

Source: apinrdw/kumora#996
