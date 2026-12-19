# On a phone, Investor Harbor's controls take a 44 px tap

The Dec 2026 redesign's phone layout asks that every control be at least 44 px tall (apinrdw/kumora#1064), a finger's height, while the side panel's rows, the chip bar and the holder moves are drawn denser than that. So a control below `md` (`PHONE` in `components/investor-harbor/phone.ts`) is hit along 44 px of its middle, however small it is drawn: `TAP` gives it a box past its own, as tall as that and as wide as it is. The search field and the "Open stock page" link, which a tap box would overhang the header with, are drawn 44 px tall there instead (`max-md:h-11`). A tap box is drawn over what lies under it, so the layout round a control leaves it that room: rows holding one sit at least 44 px apart, as do the lines of the custodian book's wrapped stock codes (its rows sit 48 px apart, since taps that only abut overlap once a pixel is rounded), the chip bar is as tall as its chips' boxes, and a name that is a control wraps rather than being cut, which would clip its box. A link is a box of its own there: an inline one wrapped over lines is hit only where its lines' text is. Drawing every control 44 px tall instead would double the panel's rows on a phone. Undoing this means re-spacing those rows, the chip bar and the wrapped names with it, or a finger's tap lands on the next row's control.

Sites:

- `apps/dashboard/src/components/investor-harbor/chip-bar.tsx`
- `apps/dashboard/src/components/investor-harbor/focus-picker.tsx`
- `apps/dashboard/src/components/investor-harbor/holder-moves.tsx`
- `apps/dashboard/src/components/investor-harbor/investor-harbor.tsx`
- `apps/dashboard/src/components/investor-harbor/phone.ts`
- `apps/dashboard/src/components/investor-harbor/refocus-link.tsx`
- `apps/dashboard/src/components/investor-harbor/side-panel.tsx`

Source: apinrdw/kumora#1064
