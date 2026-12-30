# The bubble map comes to rest when nothing changes

At lunch and after the close no figure changes, yet Market Ocean Bubbles stepped and painted its bubbles 60 times a second: with All shown (about 900 codes) the pull and the collisions never settle, so hundreds of bubbles tremble for ever. The map now makes 600 frames after the last change, about ten seconds at 60 a second, and then none, neither physics nor paint, until the next change. The owner agreed on 30 Dec 2026 that a member sees it stand still. Under reduced motion ([0146](0146-under-reduced-motion-the-bubble-map-draws-a-settled-layout.md)) it rests after one frame.

One list in the map's frame says what a frame shows, and a frame that finds it unlike the last one's is a change; nothing else wakes the map, so whatever a frame comes to show belongs in that list. A recompute counts by what it draws, not by coming: each second brings a new one, in a closed market with the same figures. A sector more than 0.5 px from where the last pack put it counts as well. Recomputes go on packing the sectors while the map rests, and before this rule a hover after a minute's rest sent the bubble under the pointer 208 px away. The Snapshot button has the map painted at rest too.

Undoing it takes back the count of quiet frames and the physics' word on its sectors.

Sites:

- `apps/dashboard/src/components/market-bubbles/bubble-map.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-physics.ts`

Source: apinrdw/kumora#1236, apinrdw/kumora#1291
