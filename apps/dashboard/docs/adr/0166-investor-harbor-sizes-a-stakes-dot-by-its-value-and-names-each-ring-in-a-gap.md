# Investor Harbor sizes a stake's dot by its value, and names each ring in a gap

ADR 0162 sized a holder's dot by the square root of its %, so on a holder focus a 30% stake in a small stock outweighed a 6% stake worth a hundred times more, and every layer was drawn at once, so names collided on busy maps. The owner chose the Sonar drawing on a prototype (apinrdw/kumora#893), and it amends 0162 in three ways. A dot of the focus's own is sized by its stake's value: its shares at the as-of day's close (ADR 0149), as a part of the largest such value on the map, its area following it; a stake with no close that day, and one on the Off list, gets a fixed small dot, and the side panel and tooltip show "—" for its value. A satellite keeps a fixed size, and a stock of the hop beyond still the size its code needs. Since a node's room on its ring follows its radius, the layout's key, which covers the radii, covers the closes: a day whose closes change the values' proportions is laid out again, and one whose closes all move together is not. Places still go by figures and ids alone.

Each ring leaves a gap at 12 o'clock, 240 layout units along it or 1.4 of a turn of a small ring, for a pill naming the band, its count and, on a stock focus, its total %. Its nodes start after the gap and go clockwise by stake to its other side, one alone at 6 o'clock, so the largest stake is still found first going round from the top. A stock's or a holder's band with no holder keeps an empty ring, which says so; a custodian's holders are of the 5% band alone, so it keeps none.

The drawing changes with it: no spoke from the focus at rest, but the hovered, pointed or selected node's; the hop beyond, the custodians and the ultimate beneficial owners who are no holder drawn only round the node that is hovered, focused from the keyboard, pointed at from the side panel, searched or selected (ADR 0169), unless a chip of the chip bar they fall under is pressed to show them for all; and labels on the largest stakes of each ring, up to 8 at least 120 layout units apart, on every holder that moved, and on the emphasised node. Every node is still laid out and in the drawing, hidden or not, so a filter or a hover moves nothing and a screen reader reaches each. Undoing it means radii by % again, which takes the closes out of the key, and rings started at the top.

Sites:

- `apps/dashboard/src/components/investor-harbor/map-drawing.tsx`
- `apps/dashboard/src/components/investor-harbor/map-emphasis.ts`
- `apps/dashboard/src/components/investor-harbor/map-scene.ts`
- `apps/dashboard/src/lib/investor-harbor-filters.ts`
- `apps/dashboard/src/lib/investor-harbor-graph.ts`
- `apps/dashboard/src/lib/investor-harbor-layout.ts`

Source: apinrdw/kumora#893, apinrdw/kumora#894
