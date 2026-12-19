# Broker inventory keeps each investor type apart

Under the Investor filter's All, the Broker inventory tab summed a broker code's foreign and domestic sides into one row and one line, and tagged it with the type behind most of its lots, so `AK [F]` showed figures that were partly domestic. The owner decided that nothing is summed across investor types: each broker code and investor type pair, written `AK.F`, is its own row in the Broker summary (and in the Net buyers and Net sellers tables, now its Buyers / Sellers segments), its own line, its own Top 5 entry and its own row in the rail (now its pinned Broker summary row), and its `[F]` or `[D]` is always the type its figures are of. A filter keeps one type, so under Foreign or Domestic a broker still has one row. The Broker summary's footer counts a broker with a row for each type once, and Lots traded is unchanged: the split moves no side between rows.

A plotted-brokers chip is a group, a pair (`AK.F` in the `brokers` param) or a bare broker code. A bare code, the only single chip a URL held before, plots each pair of that code the lens counts, so an old link keeps working and shows the broker's types apart. A summary row's click adds its pair's chip under All and its bare code's under a filter, as before; Stop plotting on the pinned row of a line a bare code plots under All drops only that row's line, leaving the code's other pairs as chips of their own (a click did this until the Broker summary pinned its plotted rows, #1069). A pair the filter leaves out plots no line, and a bare code the lens saw no side of plots a flat line with no tag.

Rejected:

- The majority type as the tag (the code before): the label claimed one type for combined figures.
- One row per broker with a foreign and a domestic column each: twice the columns, and the chart's lines would still need a pair each.
- Pair chips only, rewriting a bare code in old links: a link's chip would change meaning on parse, and under a filter a bare code is still the natural chip.

Undoing it means the summary keyed by broker again with a rule for its tag, `BrokerPair` chips in shared links read as something else or dropped, and the unit and e2e tests that assert two rows for a broker under All.

Sites:

- `apps/dashboard/src/lib/broker-inventory.ts`
- `apps/dashboard/src/lib/stock-search.ts`

Source: none
