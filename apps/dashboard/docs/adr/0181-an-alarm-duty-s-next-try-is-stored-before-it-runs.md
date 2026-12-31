# An alarm duty's next try is stored before it runs

A trading-day object stores a duty's next deadline and its count of tries in a row before the duty runs, as if this try will fail. A duty that lands then sets its own deadline and clears the count. The wait is a minute after the first failure and doubles after each one in a row, up to 6 hours.

Until Dec 2026 a failed duty was set a minute later by the code that caught its error. A cold move that outgrew the 128 MB isolate reset the object, so no code was left to catch anything, and the past deadline still stored ran the move again at once. Five July days did this around the clock from the second week of December, and were 77% of the account's billed duration from 2026-11-28 to 2026-12-17.

The count also tells a cold move's step that a try of it failed, so it puts only the objects that try didn't (ADR 0188).

At the cap a duty that resets the object is tried four times a day. A duty that a deploy fixes therefore lands within 6 hours, unless a broker codes batch or the seal sets it sooner, which also clears the count. Waiting for Streaming hours to end keeps the count.

A move that waits for Streaming hours to end then waits for its day's own minute of the next 60, the day's number modulo 60, so no two days within two months share one. Without it every waiting move started in the same second at 16:35, and those that failed stayed together at 22:35, 04:35 and 10:35: from 24 to 31 December 2026, 15 to 19 days failed within 7 to 25 seconds of each other each round (apinrdw/kumora#1466). Objects of one class can share an isolate, so days that start together can also share its 128 MB.

Sites:

- `apps/dashboard/src/server/market-live/cold-window.ts`
- `apps/dashboard/src/server/market-live/wakes.ts`

Source: none
