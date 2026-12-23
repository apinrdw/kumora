// How many disclosures each Disclosure category (GLOSSARY.md) holds
// (../../../server/disclosures/disclosure-index.ts), so an admin sees what the
// archive holds and when the rules need another category.
import { Effect } from "effect"

import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { plain } from "@/lib/format"
import type { DisclosureCategory } from "@/server/disclosures/disclosure-category"
import type { DisclosureCategories } from "@/server/disclosures/disclosure-index"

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

// A category's name; one the rules no longer have, while runs decide its
// disclosures again, by its own.
const nameOf = (category: string) =>
  Object.hasOwn(NAMES, category)
    ? NAMES[category as DisclosureCategory]
    : category

// 2.6%
const share = (disclosures: number, total: number) =>
  `${Effect.runSync(plain((disclosures / total) * 100, 1))}%`

/** Each category's count and share, the largest first; nothing before any
 * disclosure is stored. */
export function DisclosureCategoriesCard({
  categories: { categories, olderRules },
}: {
  categories: DisclosureCategories
}) {
  const total = categories.reduce((sum, each) => sum + each.disclosures, 0)
  if (total === 0) return null
  const uncategorized =
    categories.find(({ category }) => category === "uncategorized")
      ?.disclosures ?? 0
  return (
    <ArchiveCard
      title="Categories"
      aside={
        <span className="num text-secondary-text text-[13px]">
          {share(uncategorized, total)} uncategorized
        </span>
      }
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-8 text-[13px] leading-6">
        {categories.map(({ category, disclosures }) => (
          <li
            key={category}
            className="flex items-baseline gap-3 border-b border-border"
          >
            <span className="min-w-0 grow truncate">{nameOf(category)}</span>
            <span className="font-data tabular-nums">
              {Effect.runSync(plain(disclosures))}
            </span>
            <span className="font-data text-secondary-text w-14 text-right tabular-nums">
              {share(disclosures, total)}
            </span>
          </li>
        ))}
      </ul>
      {olderRules > 0 && (
        <p className="text-secondary-text text-[13px] leading-5 text-pretty">
          {Effect.runSync(plain(olderRules))}{" "}
          {olderRules === 1 ? "disclosure is" : "disclosures are"} to be
          categorized again under the current rules; each run takes up a batch.
        </p>
      )}
    </ArchiveCard>
  )
}
