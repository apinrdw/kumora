// How the admin page names each shareholding report kind (GLOSSARY.md,
// "Report kind"). Free of server imports, so the page's
// components and its route can use it.
import type { ReportKind } from "./listing.ts"

// The report kinds a parse run reads, one row each on the admin page, in the
// listing's order: every kind but Other, whose reports nothing parses.
export const PARSED_KINDS = [
  "above-5",
  "above-1",
  "investor-type",
  "investor-classification",
] as const satisfies ReadonlyArray<ReportKind>
export type ParsedKind = (typeof PARSED_KINDS)[number]

export const KIND_LABEL: Record<ReportKind, string> = {
  "above-5": "Holders above 5%",
  "above-1": "Holders above 1%",
  "investor-type": "Holdings by investor type",
  "investor-classification": "Holdings by investor classification",
  other: "Other",
}
