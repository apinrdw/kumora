# An alarm duty's next try is stored before it runs

A trading-day object stores a duty's next deadline and its count of tries in a row before the duty runs, as if this try will fail. A duty that lands then sets its own deadline and clears the count. The wait is a minute after the first failure and doubles after each one in a row, up to 6 hours.

Until Dec 2026 a failed duty was set a minute later by the code that caught its error. A cold move that outgrew the 128 MB isolate reset the object, so no code was left to catch anything, and the past deadline still stored ran the move again at once. Five July days did this around the clock from the second week of December, and were 77% of the account's billed duration from 2026-11-28 to 2026-12-17.

The count also tells a cold move's step that a try of it failed, so it puts only the objects that try didn't (ADR 0188).

At the cap a duty that resets the object is tried four times a day. A duty that a deploy fixes therefore lands within 6 hours, unless a broker codes batch or the seal sets it sooner, which also clears the count. Waiting for Streaming hours to end keeps the count.

Sites:

- `apps/dashboard/src/server/market-live/wakes.ts`

Source: none
