# A broker is inferred only when one alone fits the filing

An ownership change says what a holder bought or sold, on which day and at what price, never through which broker. The recorded days hold every running trade's broker codes, so a daily run compares each holder's buys, or sells, of a day with the stock's regular-board trades of that day, and stores the one broker they point to, or that several fit, or that none does.

- **An exact fit** names the one broker whose whole day on that side equals the filing: lots within one lot and value within 0.2%.
- **A fit by price** is tried next, and names the one broker that traded at least the filed lots, less one, at every filed price. A price it never traded at is no fit, however few lots were filed there.
- **Weaker evidence names no one**, and the tab says why. Measured on Production on 26 December 2026 against the above-5% report, where one account changed by exactly the filed shares, an exact fit was right 154 of 160 times (96%), and a day equal in lots alone 27 of 36 (75%), so lots alone don't name a broker, nor does the likeliest of several. By whole-day totals over 2,824 holder-days, one broker was equal in lots and value on 21%, one had enough lots on 14%, several on 49% and none on 13%. With the trades' prices as well, 24 of the 59 holder-days of 30 October and 15 December 2026 are named against 10 by whole days alone, and the 11 of them the report could check were right. The check covers only holders above 5%.
- **A missing trade never turns two brokers into one.** A day moved to R2 leaves behind the trades a broker codes walk filled in (ADR 0056), which the broker totals count: 38 of 12.4 million lots in the 22 stocks filed on 15 December 2026. So an exact fit is judged on the broker totals, and a fit by price counts a broker whose missing lots could make up what it lacks as one that may fit, which keeps the other from being named.

The run stores each answer in HoldingsDb with what it was matched against: the read of the ownership change (`parsed_at`), the build of the day (`built_at`) and the version of the rule (`INFERRED_BROKER_VERSION`). An answer stands only while all three are current. The run matches any other again, newest days first, and every reader compares the three itself, as nothing deletes an answer when a day is rebuilt or the rule changes. A parse run that replaces a disclosure's rows removes its answers with them.

The trades behind a named broker are stored too, so a page lists them without reading the day's tape: a day holds up to 1.2 million trades, and a match had 3 to 510.

Rejected:

- Matching when the tab is read: each stock-day is a pass over a whole day's tape, 120 R2 reads on a cold day.
- Naming the likeliest of several brokers, or listing them: the tab would guess.

Undoing this means a new rule version, a match of every filing again, and the read, which shows no broker without one.

Sites:

- `apps/dashboard/src/domain/inferred-broker.ts`
- `apps/dashboard/src/server/inferred-brokers/match-run.ts`
- `apps/dashboard/src/server/inferred-brokers/store.ts`
- `apps/dashboard/src/server/inferred-brokers/version.ts`
- `apps/dashboard/src/server/ownership-changes/store.ts`

Source: apinrdw/kumora#1177, apinrdw/kumora#1179
