# Under reduced motion the bubble map draws a settled layout

Market Ocean Bubbles' bubbles move until some time after the last change ([0207](0207-the-bubble-map-comes-to-rest-when-nothing-changes.md)), and `prefers-reduced-motion` asks for a map that doesn't move. Its physics therefore has a second way to a frame: each recompute settles the layout unseen and draws the result, and no frame moves it but a drag, so the map paints as a recompute brings something new and places its links exactly. Settling is at most a fixed count of steps in which the pull fades to nothing, with more passes of collisions in each, and not the moving map's frame run until it is still: at All (about 900 codes) that frame never is, with any count of passes tried, as the owner accepted on 29 Nov 2026. It costs a recompute 63 to 87 ms at All, measured in Node at 1x. A recompute that changes no radius, sector, member or size settles nothing. Undoing it takes back both the physics' `rest` and the map's drawing at a recompute.

Sites:

- `apps/dashboard/src/components/market-bubbles/bubble-map.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-physics.ts`

Source: apinrdw/kumora#780, apinrdw/kumora#785
