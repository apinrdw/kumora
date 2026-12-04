# An ultimate beneficial owner's link carries no stake

A register report names a company's individual controllers, each directly or through a holder, with a percentage that for an indirect row is the holder's: AADI's has 11 people through one 41.096% holder (apinrdw/kumora#835). Drawn as holdings, they would hold 452% of it. So on Investor Harbor an ultimate beneficial owner's link has no weight, value, band or move, and only the figure as the report prints it, as text, worded as the route holder's when it is indirect. Nothing is summed, no figure is compared with a band's to change it, and where the two differ, the side panel shows both and the map draws the band's; bands, totals, moves, Off lists and node sizes are the same with owners as without.

An owner that is a holder of the stock, by holder key, is that holder's one node, marked, with its holding's link as it was and no second one to the stock; one on the stock's Off list is that node, marked, and stays drawn while the Off list is hidden. Any other owner is a node with the holder's id and a kind of its own, at a 0% holder's size, so it becomes a holder, or is searched and focused by its key, without changing identity. A direct row links to the stock, an indirect one to the route's holder, when exactly one of the stock's band holders fits the route: its name is the route's by holder key, or starts with the route's words as the key counts them, because the report cuts names short. None or several link it to the stock, with the route as printed, rather than guess. A row whose name isn't one person's has no link.

Beyond a stock focus, in a holder focus and from a stock focus's owner to another stock that reports them (apinrdw/kumora#852), a row links the owner to the stock with the route as printed, since only the focus stock's holders are drawn to go through. There too it gives way to the holding's link where the owner holds the stock. A stock that only reports a holder focus is on no band's ring and lists apart from the stocks it holds.

Undoing it means giving indirect rows a stake, which the report doesn't publish.

Sites:

- `apps/dashboard/src/components/investor-harbor/owner-rows.tsx`
- `apps/dashboard/src/lib/investor-harbor-band-figure.ts`
- `apps/dashboard/src/lib/investor-harbor-filters.ts`
- `apps/dashboard/src/lib/investor-harbor-graph.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-owners.ts`
- `apps/dashboard/src/server/holdings/investor-harbor-schema.ts`

Source: apinrdw/kumora#835, apinrdw/kumora#850, apinrdw/kumora#851, apinrdw/kumora#852
