// The Disclosures page's run log filter, as its URL holds it
// (log-filter-search.ts). Kept from the run log (disclosure-run-log.ts), because
// every page loads what a route's URL parser imports.
import { Schema } from "effect"

export const RunLogFilter = Schema.Literals(["all", "not-complete"])
export type RunLogFilter = typeof RunLogFilter.Type
