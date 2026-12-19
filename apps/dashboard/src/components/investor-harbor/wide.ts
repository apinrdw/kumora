// The wide screen's step, by the viewport's width (spec apinrdw/kumora#1053,
// "Side panel shell"): from 2560 px the side panel gains a second column as
// wide as its first, which takes its Off list, and a custodian's Custodians.
// Below, the panel is one column `clamp(480px, 33vw, 720px)` wide, which is
// 720 px by 2560, so two are 1,440. Nothing grows but the room. Written once
// here in rem, as Tailwind orders an arbitrary breakpoint after its own only
// then, and as whole classes, as Tailwind reads a class only as its literal
// text.

// The page's grid with a map: the map, then the panel's two columns.
export const WIDE_PAGE = "min-[160rem]:grid-cols-[minmax(0,1fr)_1440px]"

// The page with no map, as wide as the screen.
export const WIDE_UNDRAWN = "min-[160rem]:max-w-none"

// The panel's two columns, or a node's details in two.
export const WIDE_COLUMNS =
  "min-[160rem]:grid min-[160rem]:grid-cols-2 min-[160rem]:items-start min-[160rem]:gap-x-10"
