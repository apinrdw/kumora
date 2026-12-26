// What an ownership change says of a holder: a director or commissioner of the
// company, neither, or nothing.
import { Effect, Schema } from "effect"

export const InsiderRole = Schema.Literals([
  "director-or-commissioner",
  "neither",
  "not-stated",
])
type InsiderRole = typeof InsiderRole.Type

// The role a stored `director_or_commissioner` states, null where it doesn't.
export const roleOf = (director: number | null) =>
  Effect.succeed<InsiderRole>(
    director === null
      ? "not-stated"
      : director === 1
        ? "director-or-commissioner"
        : "neither"
  )
