# The day strip reloads after the market shuts

The day strip is loaded on mount, and again past the copy the browser keeps until 17:01 WIB (`day-index.ts`): a minute after the loader first says the market shut on a day, so the 17:00 seal has written the day's row. A row its retry lands later shows on the next load. Midnight and 08:40 change the loader's answer, not the days recorded.

Market Summary reads again at the same minute, so the day it shows turns to today once today's seal has written its Day close.

Sites:

- `apps/dashboard/src/components/market-live/day-strip.tsx`
- `apps/dashboard/src/routes/_app/market-ocean.tsx`
- `apps/dashboard/src/routes/_app/market-summary.tsx`
- `apps/dashboard/src/server/market-summary/market-summary.ts`

Source: apinrdw/kumora#157
