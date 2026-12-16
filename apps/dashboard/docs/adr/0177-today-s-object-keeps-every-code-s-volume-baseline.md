# Today's object keeps every code's volume baseline

Relative volume divides a code's regular-board volume so far by its mean volume up to the same minute over the newest 20 recorded days it traded on (spec apinrdw/kumora#974). That mean is the code's volume baseline.

Each sealed day's object answers a new path, `ObjectPath.dayVolumes`: every stock's regular-board lots by WIB minute of the day, from its candles, indices left out, 404 until sealed. The cold move stores that answer beside `day-values.json` as `days/{date}/day-volumes.json`, and an emptied object answers from it; a day moved before it was stored answers 404.

Once a day, on the relay's token, today's object lists the recorded days from the day index, takes the newest 40 before today, and asks each day's object for its lots, newest first. A 404 is a day the terminal didn't keep, and is skipped. Each code counts a day it traded on until it holds 20; a code with fewer than 5 has no baseline. The object keeps the result in a table of its own, `volume_baselines`, one row per code: its day count and its running total of lots by minute. Then it writes the `volume-baselines` fact, the days it read. With the fact present, the object never reads again that day, a restart included. The read runs in a fiber of its own, outside the object's turn, so trades, books and viewers never wait on it. A failed ask fails the whole read: it is logged, nothing is kept, and the read runs again a minute later.

Book figures carry `baselineVolume`, the code's baseline at the minute the message was sent, and the page divides. The baseline moves each minute with no candle changing, so a new minute, or a read landing, schedules a delta that compares book figures again. The field was added to viewer protocol 13, which no deployed page had yet, so it isn't bumped.

A recorded day's replay (ticket apinrdw/kumora#979) needs one code's baseline for that day, from the 20 recorded days before it. `src/lib/volume-baseline.ts` holds the fold and the reading. Both run on the page as well, so the replay can fold the days from each earlier day's recorded Candles answer for that code, which hot and cold days already serve.

Rejected:

- One fact holding every code's curve: about 900 codes × 300 minutes would come close to SQLite's 2 MB cap on a value.
- Reading each code's recorded Candles answer from R2: about 900 reads per cold day, 20 days or more.
- Reading the earlier days on every trading day's schedule: asking a day the index doesn't list makes an empty object for it.
- No look-back cap: a code that rarely trades would make the object read every recorded day each morning.
- Treating a failed day as unkept: one transient error would leave that day out of every baseline until tomorrow.
- Sending each watched code's whole curve to the page: a few hundred numbers per code where one does.

Undoing it means the books lose RVOL, or another source for every code's minute volumes over 20 days.

Sites:

- `apps/dashboard/src/server/market-live/volume-baselines.ts`
- `packages/relay/src/book-figures.ts`

Source: apinrdw/kumora#978
