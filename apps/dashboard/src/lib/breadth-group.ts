// The Breadth groups as Market Ocean's URL names them (market-ocean-search.ts).
// Kept from the groups' figures (market-strip.ts), because every page loads
// what a route's URL parser imports.
import { Schema } from "effect"

/** The Breadth groups, in the order every page lists them. */
export const BreadthGroup = Schema.Literals(["up", "down", "unchanged"])
export type BreadthGroup = typeof BreadthGroup.Type
