# Market Ocean opens one viewer socket

Market Ocean puts the market map, the Order Book Sonar and Market Live Waves' panes on one screen, and each of the three pages it replaces opened its own viewer socket, so the trading-day object would have served three for one tab (spec apinrdw/kumora#908, US 55). The page opens one: on the live day the live tape's socket, selecting the selected code and watching the watchlist and IHSG, hands every viewer message to the page's stores and to the map's and the Sonar's listeners, which open none of their own; at today's close, when the tape is recorded, one listening socket selecting IHSG and watching the watchlist feeds the listeners and the watched books; on a past day none opens. A 4426 close of that one socket outdates every pane fed by it.

Rejected:

- A socket per pane, as the old pages had: three times the object's sockets and Selects for one tab, and three snapshots on every reconnect.
- A shared socket outside React, every pane subscribing: the tape's Select, its first-snapshot tracking and its reconnects would move out of `LiveTape`, which Live Waves keeps using as it is.

Undoing it means giving the map and the Sonar sockets of their own again, and a trading-day object that serves up to three times the sockets.

Sites:

- `apps/dashboard/src/routes/_app/market-ocean.tsx`
- `apps/dashboard/src/components/market-ocean/ocean-day.tsx`
- `apps/dashboard/src/components/market-live/selected-code-day.tsx`
- `apps/dashboard/src/components/market-ocean/market-listeners.ts`
- `apps/dashboard/src/components/market-live/use-viewer-socket.ts`

Source: apinrdw/kumora#908
