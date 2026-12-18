# Investor Tides fill-the-screen prototype (throwaway)

The question it answered: how should Investor Tides fill a 5120px screen, where the sticky Tide map left the column under it empty? Settled with the owner on 18 Dec 2026, on real Production data of 17 Dec 2026 and Nov 2026. Published as https://claude.ai/artifact/6ktThm1xhq1GbSazm8xxyC (private to the owner).

Verdict:

- No Tide map. Ranked tides (a diverging in/out bar per stock, in to out) shows each stock's tide.
- Stocks is the first column. Beside it, Ranked tides and four panels stay in view (sticky, the viewport's height), each scrolling on its own: Largest holder moves, Brokers, Biggest stake changes, Crossings. At 3840px and wider the five side columns share the width evenly; at 2560-3840px they make three equal columns, Ranked tides the first; below 2560px they stack in one column beside Stocks.
- Brokers: a move's whole value counts toward its first (largest) broker; Daily only, since the above-1% report lists no accounts.
- Top band: the period tape (variant 3 in index.html): each period a column with its date, net tide, in and out bars and values, and move count, scrolling sideways, newest at the right. No In/Out/Net/Crossings figures block.
- Headline: two short lines of figures, "64 holder moves in 56 stocks, 17 Dec 2026 vs 16 Dec" and "Biggest in NSSS ▲ Rp465.3 B · Biggest out VKTR ▼ Rp306.2 B", then "IDX above-5% report · valued at the day's close".

Rejected on the way: a taller sticky map, a full-width card flow, panels across the top, a one-row band of headline and strip, and a taller tide chart with a net marker.

Not committed: `data.json` (production reads). To rebuild it, save the page HTML of `/investor-tides` and `/investor-tides?kind=monthly` signed in with the owner's `__Secure-better-auth.session_token`, then:

    node extract.mjs daily.html daily-match.json
    node extract.mjs monthly.html monthly-match.json
    (cd apps/dashboard && bun <dir>/view.ts daily-match.json monthly-match.json views.json)

and compact `views.json` to `{daily, monthly}` with each view's period, against, counts, stockCount, tide, strip and stocks (the shape `index.html` reads).
