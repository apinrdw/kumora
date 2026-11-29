# The bubble map places its tooltip itself

ui-sdk's placement flips a popup to the bubble's other side when that overflows less, but moves it in along that side only, so on a phone, with no room left or right of a bubble, it cut off up to 88 px of the tooltip, its figures included. `tip-place.ts` therefore picks the corner (right, left, above, below, else over the bubble) inside the visible screen, and the map hands ui-sdk a zero-size anchor at that corner, opened downwards with no offset or padding, so ui-sdk's own placement has nothing to change. ui-sdk still opens, closes and follows the anchor. The three sites hold together: undoing one puts the tooltip off its bubble or off the screen.

Sites:

- `apps/dashboard/src/components/market-bubbles/bubble-map.ts`
- `apps/dashboard/src/components/market-bubbles/bubble-tip.tsx`
- `apps/dashboard/src/components/market-bubbles/tip-place.ts`

Source: apinrdw/kumora#780
