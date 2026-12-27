// The day profiles' look, where the page e2e has to read it back off the
// canvas (apps/e2e/support/day-profiles.ts). It imports nothing, so the e2e can
// import it.
export const DAY_PROFILES_LOOK = {
  // The strip of columns' names, above their rows, in CSS px.
  titlePx: 18,
  // The room left of a column's bars, and right of a full one, in CSS px.
  barLeftPx: 6,
  barRightPx: 4,
  // The opacity of a row outside the value area, in every column.
  dimmed: 0.4,
  // The opacity of the band at the pointed price, as a colour's two hex digits.
  bandAlpha: "26",
} as const
