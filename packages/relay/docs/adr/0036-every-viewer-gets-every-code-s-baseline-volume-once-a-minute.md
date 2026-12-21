# Every viewer gets every code's baseline volume once a minute

Market Ocean's Breadth lists show each code's Relative volume beside its volume. A Breadth row's volume comes from the page's market flow, which holds every code's day. But until now a code's Volume baseline reached the page only inside the book figures of a selected or watched code (ADR 0031), so the page could not divide for the other 900 or so codes.

So every snapshot and delta carries `baselineVolumes`: every code's baseline at the minute it was sent, in lots, keyed by code, rounded to hundredths of a lot. It leaves out a code with no baseline, or one with no lots by that minute. Every viewer gets it, whatever it selected or watches, and whether its Breadth pane shows or not. A snapshot carries it whenever any code has one. A delta carries it whole once the baselines' stamp moves (another minute, or a read landing), and the page replaces its copy. A snapshot without it clears the page's copy, and a delta without it keeps the copy. The page keeps the baselines in its market flow and divides each code's flow volume by them, so RVOL follows every trade between minutes. Viewer protocol 14 carries it. At about 900 numbers, this is 10 to 20 KB a minute per viewer.

The books keep their own `baselineVolume` in their book figures, as ADR 0031 has it. Within a minute, a book's RVOL and its Breadth row's can differ in the last place: the book counts the trades still inside their merge window, and the flow counts the trades it has heard.

Rejected:

- Sending each code's whole curve once, on connect: about 900 codes × 300 minutes in the first message, to save a few numbers a minute after it.
- Sending RVOL itself: the server's volume and the flow's would differ, and RVOL would lag the Volume column beside it until the next minute.
- Sending it only while the Breadth pane shows: the viewer would need to say so, a new upward message, and RVOL would be blank for a moment on every switch to the tab.
- Making the books read the same per-minute baselines and dropping `baselineVolume` from book figures: one source for both, but a second change to the protocol that the Breadth column doesn't need.

Undoing it means the Breadth lists lose RVOL, or find another way to get every code's baseline.

Sites:

- `apps/dashboard/src/lib/bubbles.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `packages/relay/src/book-figures.ts`
- `packages/relay/src/envelope.ts`

Source: none
