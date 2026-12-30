# Market Ocean's header keeps one height while its day loads

Three things in Market Ocean's header strip come in late: IHSG, the live day's five figures and the market phase. Each used to take up room only once it was there, so one load on a phone drew the header at three heights or more, the last 47 px taller than the first. Everything under it moved down each time, and when the page was scrolled the browser scrolled along by as much. Lightweight Charts reads a finger's place on the whole page, so it took that scroll for the finger's own way, and a sideways drag that had just begun panned nothing.

So the header is as tall in the server's render as with a full day's figures, at every width of the window. Each late part holds a place as wide as its longest text of a usual day. Until that comes, a figure is a dash and the phase is empty. The figures and the phase break into lines inside a box of their own, so only the window's width adds a line there, never a text. The figures share one font for that too: the Breadth counts are buttons, and with a button's own font they were wider than their places. A new part of the strip, or a longer text, needs its place too: `market-ocean-phone.spec.ts` compares the two heights at widths from 320 to 2560 px.

The reload prompt under the header holds no place. It comes at most once, after a Release.

Rejected:

- Turning off the browser's scroll anchoring on this page: the drag would pan, but the charts would jump down under the finger.
- A fixed height for each range of widths: every change to a text or a font would need them measured again.

Sites:

- `apps/dashboard/src/components/market-ocean/ocean-figures.tsx`
- `apps/dashboard/src/components/market-ocean/ocean-panes.tsx`

Source: apinrdw/kumora#1391
