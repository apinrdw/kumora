# A retried cold move step puts only what its failed tries didn't

A cold move stores its progress only once a step lands (ADR 0067), so a step that fails partway is tried again from where it started. Until Dec 2026 that try put every object again. After #1008 stopped the retry loop, Production's moves still showed about 5 puts a key, each a Class A operation (apinrdw/kumora#1087).

So a step tried again after a failed try (the move duty's count of failed tries, ADR 0181, is above zero when it starts) asks the bucket for each key first, and passes over a key it already holds. A head is a Class B operation, about a twelfth of a put's price. A held key is safe to keep. An R2 put lands whole or not at all, a step's progress is stored only once it lands, and from the move's start a batch writes nothing (`Fact.move` is never cleared while the day is hot), so the object holds the bytes this try would put. A move that never fails puts each key once and heads none. The last step, which writes `status.json`, `day-values.json`, `day-volumes.json` and then `manifest.json`, always puts its four objects again, so the manifest still lands last. A failed step also names itself in its error: the step and where it started, how many objects it put and found stored, and the last key it put, which the move's "Day not moved" log carries.

Storing finer progress, a fact per code or per segment, was the alternative. It needs no extra request, but it changes `Fact.move`'s shape for moves underway in Production, and it writes a row to the day's object for each object stored, against the move's row budget (ADR 0067). A head before every put of every move was the other. It costs a Class B operation and most of a second for each of a day's ~14,000 objects, though most moves never fail.

Sites:

- `apps/dashboard/src/server/market-live/cold-days.ts`
- `apps/dashboard/src/server/market-live/trading-day.ts`

Source: apinrdw/kumora#1087
