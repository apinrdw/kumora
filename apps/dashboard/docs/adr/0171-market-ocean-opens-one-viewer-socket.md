# Market Ocean opens one viewer socket

Market Ocean puts the market map, the Order Book Sonar and Market Live Waves' panes on one screen, and each of the three pages it replaces opened its own viewer socket, so the trading-day object would have served three for one tab (spec apinrdw/kumora#908, US 55). The page opens one: on the live day the page's own socket, selecting the selected code and watching the watchlist and IHSG, hands every viewer message to the page's stores and the book alerts, and to the map's and the Sonar's listeners, which open none of their own; at today's close, when the tape is recorded, one listening socket selecting IHSG and watching the watchlist feeds the listeners and the watched books; on a past day none opens. A 4426 close of that one socket outdates every pane fed by it.

Rejected:

- A socket per pane, as the old pages had: three times the object's sockets and Selects for one tab, and three snapshots on every reconnect.
- A shared socket outside React, every pane subscribing: the socket's Select, its first-snapshot tracking and its reconnects follow the page's selection, which React holds.
- The live tape's socket, as the page first had: the page lost its live feed whenever the Running trades pane did not render. The page owns the socket since apinrdw/kumora#998, and Running trades left the page in apinrdw/kumora#1003 (spec apinrdw/kumora#996).

Undoing it means giving the map and the Sonar sockets of their own again, and a trading-day object that serves up to three times the sockets.

Sites:

- `apps/dashboard/src/routes/_app/market-ocean.tsx`
- `apps/dashboard/src/components/market-ocean/ocean-day.tsx`
- `apps/dashboard/src/components/market-live/selected-code-day.tsx`
- `apps/dashboard/src/components/market-ocean/market-listeners.ts`
- `apps/dashboard/src/components/market-live/use-viewer-socket.ts`

Source: apinrdw/kumora#908, apinrdw/kumora#996
