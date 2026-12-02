# A crossing counts toward the tide only above the report's threshold

A stock's tide on Investor Tides is its holders' change in shares, valued at the period's close. An Up or a Down counts its change. A crossing (a New or an Off-list holder) counts only its stake above the report's threshold (5% for Daily, 1% for Monthly): a New holder's shares times 1 − threshold ÷ its stake now, an Off-list holder's last shares times 1 − threshold ÷ its stake before. The report lists nobody under its threshold, so that part is all that surely crossed. A Transfer counts nothing.

The first design left crossings out of the tide. On real data that showed AADI at +Rp23.6 T in Nov 2026, when Adaro Strategic Investments went Off list from 41.1% and its shares reached holders moving Up: a redistribution read as an inflow. Counting a crossing's whole holding would overstate a holder moving from 4.9% to 5.1%. The owner chose the minimum on 2 Dec 2026, which nets AADI to about +Rp0.6 T.

Undoing it means changing the domain function and the strip's SQL together, and the Value column's "at least" marking.

Sites:

- `apps/dashboard/src/domain/holdings.ts`
- `apps/dashboard/src/server/holdings/investor-tides.ts`

Source: none
