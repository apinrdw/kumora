// The steps of a wide screen, at which the page puts the map on the left and
// the side panel in columns on its right, by the viewport's width
// (apinrdw/kumora#869): two columns of 470 px from 2400, three of 480 from
// 3200, and 560, 560 and 1120 from 4400, the last with the hop beyond in two
// tables. Below 2400 nothing moves. The `min-[150rem]:`, `min-[200rem]:` and
// `min-[275rem]:` classes of investor-harbor.tsx and side-panel.tsx are these:
// in rem, as Tailwind orders them after its own breakpoints only then.
export const WIDEST = "(width >= 275rem)"
