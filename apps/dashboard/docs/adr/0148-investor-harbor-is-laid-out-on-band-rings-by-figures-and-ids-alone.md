---
Status: superseded by ADR-0162
---

# Investor Harbor is laid out on band rings, by figures and ids alone

A force layout put a 20% holder and a 1% holder anywhere, so a band couldn't be read from a node's place, and it seeded places from the nodes' order. Investor Harbor is now laid out on rings: the focus at the centre, its 5% band, its 1% band and its Off list each on a ring by stake, clockwise from the top, and the hop beyond and the custodians on one outer ring, each in the fan of the node of its heaviest link. A custodian whose heaviest link is the focus's own fans out at the top. An ultimate beneficial owner that is no holder is on the outer ring too, as of the hop beyond: it has no band, and its links weigh nothing (ADR 0155), so of several the tie is broken by id. Each graph node carries its `hop`, the one thing the layout can't tell from its band and stake.

Places go by the graph's figures and ids alone: ties break by id in code-point order, so neither the order nodes arrive in nor the browser's language moves a node, and a reload gives the same picture. The layout's key therefore covers every figure a place goes by, and a holder whose stake changed is laid out again, where the force layout kept its place. A node and its ring have their place whether the legend's filters show or hide them, so a filter moves none. Dots don't overlap by construction: a ring grows with its dots, and the outer ring adds rows as it crowds. The rings, and the dots of a band's, are further apart than that needs, as in the owner's prototype, so that at about 40 nodes the names under the dots can be read. That holds in layout units. On screen a stock keeps the size its code needs, so the outer ring's spacing grows with its radius, and the dots of a hub larger than `investor-harbor-layout.ts` names still touch when fitted. Undoing it means another layout with those guarantees, and a drawing without rings.

Sites:

- `apps/dashboard/src/lib/investor-harbor-graph.ts`
- `apps/dashboard/src/lib/investor-harbor-layout.ts`
- `apps/dashboard/src/components/investor-harbor/map-scene.ts`

Source: apinrdw/kumora#790, apinrdw/kumora#791, apinrdw/kumora#792, apinrdw/kumora#794
