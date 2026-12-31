# The bubble map comes to rest when nothing changes

At lunch and after the close no figure changes, yet Market Ocean Bubbles stepped and painted its bubbles 60 times a second: with All shown (about 900 codes) the pull and the collisions never settle, so hundreds of bubbles tremble for ever. The map now makes 600 frames after the last change, about ten seconds at 60 a second, and then none, neither physics nor paint, until the next change. The owner agreed on 30 Dec 2026 that a member sees it stand still. Under reduced motion ([0146](0146-under-reduced-motion-the-bubble-map-draws-a-settled-layout.md)) it rests after one frame.

Two lists in the map's frame say what a frame shows, so whatever a frame comes to show belongs in one of them. A change in the first moves the map: a recompute that draws something new, a resize, a drag, the motion setting, the canvas coming back on the screen or to another pixel ratio. A change in the second only marks it: the hovered or focused bubble or label, the search, the selected code, and an image or font that has arrived, such as the logo a hovered bubble grows large enough to show. A recompute counts by what it draws, not by coming: each second brings a new one, in a closed market with the same figures. A sector more than 0.5 px from where the last pack put it counts as well. Recomputes go on packing the sectors while the map rests, and before this rule a hover after a minute's rest sent the bubble under the pointer 208 px away. The Snapshot button has the map painted at rest too.

A mark alone never moves the bubbles of a map at rest. It is painted at once, the hovered bubble grows or shrinks to its size, and the map paints nothing again. A small bubble at the map's edge is still drawn further in as it grows, so that all of it shows; its place stays. The first version of this rule woke the map for a mark too, and at All, whose bubbles never settle, a hovered bubble wandered up to 49.5 px in 3 s; the owner chose on 30 Dec 2026 that a hover leaves it still. The search and the selected code follow the same rule, since neither says anything new of the market. On a map that is still moving, a mark starts the 600 frames again, as any change does.

Undoing it takes back the count of quiet frames, the physics' word on its sectors and its frame that only marks.

Sites:

- `apps/dashboard/src/components/market-bubbles/bubble-map.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-physics.ts`

Source: apinrdw/kumora#1236, apinrdw/kumora#1291, apinrdw/kumora#1433
