# Insider net buying counts insider trades alone, each once, on read

Ownership changes file repo, share lending, moves of shares held as collateral, restructuring other than a portfolio's, pay in shares, and tender offers, rights issues and buybacks as buys and sells beside real trades, state the same trades again in corrections and refilings, and some don't add up. Adding the Insider tab's rows up says nothing of whether insiders bought. So insider net buying counts only insider trades, each once, and works them out from the stored reports whenever the tab is read. Nothing of it is stored: the purpose keywords and the matching rules will be corrected as ownership changes show new spellings, and a change of rule then applies at once, to every stock, with no migration or run.

- **What counts** is told by keywords over the purpose as filed, in one tested file. A purpose that matches none is a trade, so a missed keyword counts too much rather than hiding a trade.
- **A replaced report** is matched within one stock and holder key, on figures as filed, before any period is applied. A correction replaces the earlier report it shares most transactions with, or with none shared the latest with its shares before or after. A report not marked as a correction replaces one with all its transactions: one with its holdings too, else the latest, unless it starts from the holding one of them ends at, as the holder's next report does. A disclosure's reports of one holder are matched together, the best pair first, each replacing one report at most. So the read takes every report the stock has, not the last year's alone: a correction of a report from before the year, matched without it, would replace another. It reads the newest changes that fit a row budget (ADR 0133), and counts one of the last year past it as not read yet.
- **KSEI moves use the same match**, over the reports their own read holds: where the Insider tab accounts for a KSEI move, a report replaced, and what it replaced in turn, have only moves of the last of them that has any, so a trade they each state doesn't take a move for each.
- **A report whose shares don't add up** is out, and still replaces. One marked only for a date counts, its transactions with no usable date on the day it was published.
- **A trade's value** is its shares at the price filed, never at a close standing in. The price is checked against the close of the built day nearest the trade's own, within 30 days and on its side of any split: within 10 times either way it is a price a share; else, when price ÷ shares is, it is the trade's total; else, or with no close, the trade has no value and its lots still count. The figure says how many have none.
- **One answer** gives the table's figures and, for each report, what was left out and why, so the table and the list can't disagree.

Rejected:

- Stored totals: each change of keyword or rule would need a rebuild, and a correction read late would change days already summed.
- Workers AI reading purposes: it costs neurons for each purpose, its answers move with its model, and about 1,200 distinct purposes in 20,000 transactions fit a short keyword list a person can check.
- Leaving out matched transfers between two holders, 213 pairs by 26 December 2026: a negotiated trade between two insiders looks the same, and no figure filed tells them apart when the purpose doesn't.

Undoing this means storing the totals with a rebuild for each rule change, and a second definition of which reports count for the list to agree with.

Sites:

- `apps/dashboard/src/domain/insider-purpose.ts`
- `apps/dashboard/src/domain/ksei-moves.ts`
- `apps/dashboard/src/domain/net-buying.ts`
- `apps/dashboard/src/domain/replaced-reports.ts`
- `apps/dashboard/src/domain/trade-value.ts`
- `apps/dashboard/src/server/ownership-changes/insider-tab.ts`
- `apps/dashboard/src/server/ownership-changes/ksei-moves.ts`
- `apps/dashboard/src/server/ownership-changes/net-buying.ts`

Source: apinrdw/kumora#1165, apinrdw/kumora#1167, apinrdw/kumora#1168
