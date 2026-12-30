# Late-arriving broker data are their own cached resources

A recorded day's tape and sweeps answers are cached for a year once its day takes no more broker codes (ADR 0206), but broker codes and the brokers behind each sweep arrive after the seal, and a later batch may still change them. So the codes answer and the sweep brokers answer are their own resources, cached as the codes answer is and never immutable. A batch of codes leaves the tape's answer as it is unless it corrects a board (ADR 0206), and the codes answer covers the trades the tape answer at the same cursor (`at`, and `before` when given) holds, picked the same way, so the page sends no trade numbers.

Sites:

- `apps/dashboard/src/server/market-live/recorded-answers.ts`

Source: apinrdw/kumora#343
