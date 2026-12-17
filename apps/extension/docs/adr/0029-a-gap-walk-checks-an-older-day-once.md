# A gap walk checks an older day once

Each run gap-walked every older day on the incomplete days from Stockbit, and the check of the last 10 days put back any day Production still showed short. A day whose missing trades Stockbit's tape doesn't have stays incomplete after any number of walks, so the same days were walked on every run, every evening, spending Stockbit calls and holding up the History walk and the extra target's catch-up. Now an older day gets one gap walk, on a later evening than its own. A walk that fetched every missing range and left the day incomplete (`unserved: incomplete`) makes it a checked day: it leaves the incomplete days, joins the checked days in `chrome.storage.local` (`brokerCodesCheckedDays`), and the check of the last 10 days skips it. A History day the walk leaves incomplete is checked at once, since the History walk is the same gap walk on a later evening, and the History walk skips a day already checked, as one the older-days walk checked where a lost position ends (ADR 0030). A walk that stops partway checks nothing, and a `walked` or `no-rows` end leaves the list as before. A day that left the list complete is not checked, so a rule change that makes it fall short (#437) still rejoins it for its one walk. The checked days are pruned to the last 10 closed trading days each run, the only days the check can reach.

The trade-off: a hole Stockbit fills later than the next evening is never fetched. Nothing walks a checked day again, neither on a schedule nor from a control.

Sites:

- `apps/extension/src/worker/broker-codes/run-queue.ts`
- `apps/extension/src/worker/broker-codes/history.ts`
- `apps/extension/src/worker/settings.ts`

Source: apinrdw/kumora#963
