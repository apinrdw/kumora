# Market Ocean switches two stable tab groups and re-homes width-only tabs

Until Dec 2026 Market Ocean's tab bars were hand-built, had no arrow-key navigation, and grouped its panes differently at each width: the right column's bar mixed the map and the Sonar with All codes and Running trades, so a pane moved bar as the window was resized. Its panes now sit in two ui-sdk Tabs groups that hold the same panes at every width (spec apinrdw/kumora#983): Market (Map, Sonar, and Events below 2560 px, the Sonar holding the events from there, and Breadth, added by spec apinrdw/kumora#1022) and Code (Sweeps, Watchlist sweeps, All codes), with a Watchlist · Book bar below 1280 px only. The selected code's readout is in no Code tab: it sits right under the book at every width, in the Book tab below 1280 px and in a cell of its own from there (spec apinrdw/kumora#996), so an old link's `pane=readout` opens the Code bar's first tab, as does `pane=tape`, since Running trades left the page (spec apinrdw/kumora#996). Each bar keeps its own URL key, `market`, `pane` and `column`, and an old link's `pane` naming a Market or Watchlist · Book tab is read into that bar's key.

ui-sdk hides an unselected panel with a layered `display:none !important` that no width class can undo, so a pane that is a tab at some widths and fixed at others (the watchlist books, the book, the readout and the Sonar's event feed) can't be revealed by CSS. Each is rendered once into a DOM node that moves between its tab panel and its fixed place on the width media query (`useHome`; a pane rendered whole goes through `useRehomed`, while the Sonar portals its event feed into the node itself), so its React tree and its subscriptions, the page's one viewer socket among them (ADR 0171), never remount on a resize. Every panel stays mounted, and a bar renders only the tabs it offers at that width.

The Sonar and Breadth rest while another tab covers them (apinrdw/kumora#1278): each is in a React `Activity`, which keeps its state and DOM and stops its effects, so its timers and store subscriptions stop. Before, 300 hidden Sonar rows redrew every second. The Sonar also draws the feed the Events tab shows below 2560 px, so it rests only when neither tab is shown. The page's socket, its stores, the book alerts and the sweep sound sit above the panels and never rest. That sets three rules:

- What a resting pane shows is read again before the browser paints it: from a store in render, or in a layout effect, as the scanner ranks (`use-ranking.ts`). An ordinary effect runs after that paint and would flash old figures.
- What a pane must have when it first shows, or must do while hidden, belongs to the page. The Special Monitoring Board's codes are asked for there.
- A resting pane is not in the server's HTML, and a pane that starts at rest places nothing it portals: from 2560 px the event feed enters the page when the Sonar first shows.

The map doesn't rest: hiding it so would throw away its painter and its layout.

Rejected:

- Rendering a width-only pane twice, once per place: two trees, two sets of subscriptions, and state lost on every resize.
- Revealing a hidden tab panel by width in CSS: ui-sdk's layered rule wins.
- Unmounting a covered pane: its search, scroll and settings in progress would go with it.
- One `pane` key for every bar: a pick in one bar would change what another shows.

Undoing it means bars that differ by width again, or ui-sdk hiding panels in a way a class can override, after which the panes need not move.

Sites:

- `apps/dashboard/src/components/market-ocean/ocean-layout.tsx`
- `apps/dashboard/src/lib/market-ocean-search.ts`
- `apps/dashboard/src/components/use-rehomed.tsx`

Source: apinrdw/kumora#983, apinrdw/kumora#996, apinrdw/kumora#1031, apinrdw/kumora#1278
