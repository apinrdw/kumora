# Today's object keeps every code's volume baseline

Relative volume divides a code's regular-board volume so far by its mean volume up to the same minute over the newest 20 recorded days it traded on (spec apinrdw/kumora#974). That mean is the code's volume baseline.

Each sealed day's trading-day object (`apps/dashboard`) answers a new path, `ObjectPath.dayVolumes`: every stock's regular-board lots by WIB minute of the day, from its candles, indices left out, 404 until sealed. The cold move stores that answer beside `day-values.json` as `days/{date}/day-volumes.json`, and an emptied object answers from it. The days moved before #978 had none, so each answered 404 and every live baseline quietly lost them: on 2026-12-17 SINI's averaged the 10 hot days alone and read RVOL 2.4 where its 20 days gave 1.6. An admin's `POST /api/admin/day-volumes/<date>` (gated by `admin.backfill-day-volumes`, private and uncached like ADR 0141's route) builds a cold day's from its stored Candles answers, listed from R2, about 900 reads in one Worker call, and stores it; it answers 201 when it stored them, 200 when they were stored already, 409 for a day not cold, whose object answers them itself. An admin runs it once over every cold day without them.

Once a day, on the relay's token, today's object lists the recorded days from the day index, takes the newest 40 before today, and asks each day's object for its lots, newest first. A 404 is a day the terminal didn't keep, and is skipped with a warning naming the day: the index lists it, so it shortens every baseline. Each code counts a day it traded on until it holds 20; a code with fewer than 5 has no baseline. The object keeps the result in a table of its own, `volume_baselines`, one row per code: its day count and its running total of lots by minute. Then it writes the `volume-baselines` fact, the days it read. With the fact present, the object never reads again that day, a restart included. The read runs in a fiber of its own, outside the object's turn, so trades, books and viewers never wait on it. A failure that asking again can cure fails the whole read: the day index or a day's object can't be reached or answers an error, or storage refuses the result. It is logged, nothing is kept, and the read runs again a minute later. Each reaches the retry as a typed error, never a defect, which the retry would not see. A day whose answer doesn't decode is a day not kept, logged and skipped like a 404: the day would answer the same text again.

A partial day is left out of every baseline, as a day the code didn't trade is (ticket apinrdw/kumora#1006): a recorded day with a relay gap that covers a minute or more of session 1 and 2, counted together, a gap still open at the seal running to their end. Its lots miss what traded in the gap, so counting it pulls the baseline down and pushes Relative volume up. Before a day's lots, the read asks the day's object for its recorded Gaps answer, at its recorded-day path; a cold day's is its stored gzip, inflated unless the fetch already did. A partial day's lots are never asked for. A Gaps answer of 404 or one that doesn't decode is a day not kept, logged and skipped like its lots; any other error fails the read, which runs again. `isPartialDay` in `apps/dashboard/src/lib/volume-baseline.ts` holds the rule for both folds.

Book figures carry `baselineVolume`, the code's baseline at the minute the message was sent, and the page divides. The baseline moves each minute with no candle changing, so a new minute, or a read landing, schedules a delta that compares book figures again. Viewer protocol 13 carries it (`packages/relay/docs/adr/0030-book-figures-count-the-trades-still-inside-their-merge-window.md`).

A recorded day's replay (ticket apinrdw/kumora#979) needs one code's baseline for that day, from the 20 recorded days before it. `apps/dashboard/src/lib/volume-baseline.ts` holds the fold, the reading and the 40-day cap. All three run on the page as well: once per day and code shown, the replay takes the newest 40 days of the day strip before that day and folds that code's recorded Candles answer from each, which hot and cold days already serve, 4 at a time, newest first. A 404 is a day the terminal didn't keep. It stops asking once the code holds 20 traded days, as the object's fold would not count later ones, so a code that trades daily costs 20 asks. It asks each day's relay gaps beside its candles and leaves a partial day out, as the object does. A failed ask leaves the replay without RVOL until the day or code is chosen again.

Rejected:

- One fact holding every code's curve: about 900 codes × 300 minutes would come close to SQLite's 2 MB cap on a value.
- Reading each code's recorded Candles answer from R2: about 900 reads per cold day, 20 days or more.
- Reading the earlier days on every trading day's schedule: asking a day the index doesn't list makes an empty object for it.
- No look-back cap: a code that rarely trades would make the object read every recorded day each morning.
- Building a missing cold day's lots on the first ask: about 900 R2 reads per such day in the morning's read.
- Failing the read on a listed day's 404: one unkept day would leave every code without RVOL.
- Treating a failed day as unkept: one transient error would leave that day out of every baseline until tomorrow.
- Retrying an answer that doesn't decode: it fails the same way each minute, and no code gets a baseline that day.
- Sending each watched code's whole curve to the page: a few hundred numbers per code where one does.
- Leaving out every day whose index row carries the `gap` flag: its gaps are usually a few seconds long, so nearly every day would go.
- Measuring each gap against session 1 and session 2 apart: a gap across the break that hides 30 s of each misses as many lots as one minute inside either.

Undoing it means the books lose RVOL, or another source for every code's minute volumes over 20 days.

Sites:

- `apps/dashboard/src/components/market-live/recorded-day.tsx`
- `apps/dashboard/src/lib/recorded-day.ts`
- `apps/dashboard/src/lib/volume-baseline.ts`
- `apps/dashboard/src/server/market-live/cold-bucket.ts`
- `apps/dashboard/src/server/market-live/cold-days.ts`
- `apps/dashboard/src/server/market-live/day-calls.ts`
- `apps/dashboard/src/server/market-live/day-volumes-backfill.ts`
- `apps/dashboard/src/server/market-live/routes.ts`
- `apps/dashboard/src/server/market-live/trading-day-object.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`
- `apps/dashboard/src/server/market-live/volume-baselines.ts`
- `packages/relay/src/book-figures.ts`

Source: apinrdw/kumora#978, apinrdw/kumora#1006
