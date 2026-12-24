// Each Disclosure category's name (GLOSSARY.md), as the Categories card and
// the Disclosure list show it.
import { Effect, Option, Schema } from "effect"

import {
  DisclosureCategory,
  NOT_CATEGORIZED_YET,
  type StoredCategory,
} from "@/server/disclosures/disclosure-category"

const NAMES: Record<DisclosureCategory, string> = {
  "register-report": "Register report",
  "ownership-change": "Ownership change",
  "shareholder-structure": "Shareholder structure",
  "notice-proof": "Notice proof",
  "financial-statement": "Financial statement",
  "annual-report": "Annual report",
  "shareholder-meeting": "Shareholder meeting",
  "public-expose": "Public expose",
  "structured-warrant": "Structured warrant",
  "fund-report": "Fund report",
  "bond-sukuk": "Bond and sukuk",
  "corporate-action": "Corporate action",
  "offering-and-listing": "Offering and listing",
  "exchange-notice": "Exchange notice",
  "exchange-inquiry": "Exchange inquiry",
  "management-change": "Management change",
  "material-transaction": "Material transaction",
  "periodic-report": "Periodic report",
  "company-info-and-press": "Company info and press",
  uncategorized: "Uncategorized",
}

const currentOf = Schema.decodeUnknownOption(DisclosureCategory)

// A category's name, or Not categorized yet; a retired one, while runs
// decide its disclosures again, by its stored name.
export const nameOf = Effect.fnUntraced(function* (
  category: StoredCategory | typeof NOT_CATEGORIZED_YET
) {
  if (category === NOT_CATEGORIZED_YET) return "Not categorized yet"
  return Option.match(currentOf(category), {
    onNone: () => category,
    onSome: (current) => NAMES[current],
  })
})
