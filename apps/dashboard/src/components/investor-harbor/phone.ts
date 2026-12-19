// Where the page stacks the map over its panel: below Tailwind's default
// `--breakpoint-md`, which styles.css keeps, as the `md:` classes of
// investor-harbor.tsx and side-panel.tsx have it.
export const PHONE = "(width < 48rem)"

// On a phone, a control a finger hits along 44 px of its middle however small
// it's drawn: a box past its own, as tall as that and as wide as it is. Rows
// that hold one leave it that room, or the next row's covers it.
// Decision: on a phone, Investor Harbor's controls take a 44 px tap
// (apps/dashboard/docs/adr/0190-on-a-phone-investor-harbors-controls-take-a-44-px-tap.md)
export const TAP =
  "max-md:relative max-md:after:absolute max-md:after:inset-x-0 max-md:after:top-1/2 max-md:after:h-11 max-md:after:-translate-y-1/2 max-md:after:z-1"
