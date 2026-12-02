// The steps of a wide screen, by the viewport's width (apinrdw/kumora#893,
// "Wide screens get columns, not scaling"): from 2400 px the side panel is
// 900 px wide and its sections sit in two columns, its tabs becoming columns,
// and from 3600 it is 1,340 px wide in three. Nothing grows but the room. The
// `min-[150rem]:` and `min-[225rem]:` classes of investor-harbor.tsx,
// side-panel.tsx and start-page.tsx are these: in rem, as Tailwind orders
// them after its own breakpoints only then, and written out in each, as
// Tailwind reads a class only as its literal text.
export const WIDE_SCREEN = "(width >= 150rem)"
