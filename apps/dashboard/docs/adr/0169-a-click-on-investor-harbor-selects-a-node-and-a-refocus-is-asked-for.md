# A click on Investor Harbor selects a node, and a refocus is asked for

A click on a node of Investor Harbor refocused the map on it, so a reader who only wanted to look at a holder lost the map they were on, and a touch had no way to show a hub's satellites, as a tap on it refocused. The owner chose the Sonar prototype (apinrdw/kumora#893), whose main gesture is selection. A click, a tap, or Enter or Space on a node selects it: the node is ringed in Teal outside the hover's ring and named `aria-current`, its satellites are drawn as a hovered node's are and stay drawn, and the side panel shows its details in place of the focus's overview. A click on the focus or on empty map, Esc anywhere but a field, or the panel's "← Overview" selects none; a click on a custodian, which opens no map, leaves the selection as it is. The map is refocused only when asked: by the details' "Center on" button, or a double-click on a node, whose second click must not end a drag. The side panel's holder rows and holder moves rows select their node too, and the details' other holdings are links that refocus, as every other side panel link still is. The selection is the page's, kept while the map still draws its node and dropped on a refocus; it is in no URL. Undoing it means a click that refocuses again, the e2e contract that tests it (`apps/e2e/tests/investor-harbor.spec.ts`), and a panel without details.

Sites:

- `apps/dashboard/src/components/investor-harbor/investor-harbor-graph.tsx`
- `apps/dashboard/src/components/investor-harbor/investor-harbor.tsx`
- `apps/dashboard/src/components/investor-harbor/map-canvas.ts`
- `apps/dashboard/src/components/investor-harbor/select-button.tsx`
- `apps/dashboard/src/components/investor-harbor/side-panel.tsx`

Source: apinrdw/kumora#893, apinrdw/kumora#895
