// How the admin page names each shareholding report kind (GLOSSARY.md,
// "Report kind"). Free of server imports, so the page's
// components and its route can use it.
import { WibDate } from "@workspace/relay"
import { Schema } from "effect"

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

// Names one parsed report: its kind and the date it bears.
export const ParsedReportKey = Schema.Struct({
  kind: Schema.Literals(PARSED_KINDS),
  date: WibDate,
})
export type ParsedReportKey = typeof ParsedReportKey.Type

// What each kind's reports are dated by, a date of each.
export const PARSED_UNIT = {
  "above-5": "day",
  "above-1": "month",
  "investor-type": "month",
  "investor-classification": "month",
} as const satisfies Record<ParsedKind, "day" | "month">

export const KIND_LABEL: Record<ReportKind, string> = {
  "above-5": "Holders above 5%",
  "above-1": "Holders above 1%",
  "investor-type": "Holdings by investor type",
  "investor-classification": "Holdings by investor classification",
  other: "Other",
}
