# The History walk goes oldest first

Stockbit serves a rolling window of past days and drops its oldest one as each new day is added (the owner, 2026-12-17: 2025-10-01 was the oldest). The History walk went newest first, at about 4.5 trading days a night, so on 2026-12-17 it stood at 2026-04-24 with about 135 trading days left, and each night it took cost the far end of them a day for good.

It now starts at 2025-10-01 and walks up to the days already done. A day Stockbit has dropped, or a holiday, answers with no rows and is stepped over, so the walk finds the window's edge without knowing its length. It ends once it meets the days already done: the window only moves forward, into days that are walked. The rule that 15 empty weekdays in a row end the walk is gone with the direction that needed it.

The position keeps its storage key. `oldest` still names the day the newest-first walk reached, so an install carries on below it, and `filled` is how far up the new walk has come. The extra target keeps a second position for the filled days, which it catches up first.

Sites:

- `apps/extension/src/worker/broker-codes/history.ts`

Source: none
