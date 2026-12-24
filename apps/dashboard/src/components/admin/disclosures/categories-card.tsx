// How many disclosures each Disclosure category (GLOSSARY.md) holds
// (../../../server/disclosures/disclosure-index.ts), so an admin sees what the
// archive holds and when the rules need another category, and the switch
// that turns parsing on or off for each Parsed category
// (../../../server/disclosures/parsed-categories.ts).
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { useHydrated } from "@tanstack/react-router"
import { clientRuntime } from "@workspace/client"
import { loadServerFn } from "@workspace/server/loader"
import { Effect, Option, Schema } from "effect"

import {
  OutcomeLine,
  useAccountAction,
} from "@/components/account/account-section"
import { ArchiveCard } from "@/components/admin/archive/archive-card"
import { callOutcome } from "@/components/admin/archive/call-outcome"
import { plain } from "@/lib/format"
import { setCategoryParsingFn } from "@/server/admin/disclosures.functions"
import {
  DisclosureCategory,
  NOT_CATEGORIZED_YET,
  type StoredCategory,
} from "@/server/disclosures/disclosure-category"
import type { DisclosureCategories } from "@/server/disclosures/disclosure-index"
import type { Parsing } from "@/server/disclosures/parsed-categories"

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

// A category's name; a retired one, while runs decide its disclosures again,
// by its stored name.
const nameOf = Effect.fnUntraced(function* (
  category: StoredCategory | typeof NOT_CATEGORIZED_YET
) {
  if (category === NOT_CATEGORIZED_YET) return "Not categorized yet"
  return Option.match(currentOf(category), {
    onNone: () => category,
    onSome: (current) => NAMES[current],
  })
})

// 2.6%
const share = Effect.fnUntraced(function* (disclosures: number, total: number) {
  return `${yield* plain((disclosures / total) * 100, 1)}%`
})

// Decision: each parsed category has a parse run of its own
// (apps/dashboard/docs/adr/0195-each-parsed-category-has-a-parse-run-of-its-own.md)
function ParsingSwitch({ category, parsing }: Parsing) {
  const hydrated = useHydrated()
  const { pending, outcome, run } = useAccountAction()
  const set = (on: boolean) =>
    clientRuntime.runFork(
      run(
        callOutcome(
          loadServerFn(() =>
            setCategoryParsingFn({ data: { category, parsing: on } })
          ),
          () => `Parsing ${on ? "on" : "off"}.`,
          "Couldn't switch parsing. Try again."
        )
      )
    )
  return (
    <li className="flex flex-col gap-1">
      <label className="flex items-center justify-between gap-3">
        <span>{Effect.runSync(nameOf(category))}</span>
        <Switch
          checked={parsing}
          disabled={!hydrated || pending}
          onCheckedChange={set}
        >
          <SwitchThumb />
        </Switch>
      </label>
      <OutcomeLine outcome={outcome} />
    </li>
  )
}

/** Each category's count and share, the largest first, Not categorized yet
 * among them apart from Uncategorized, and each parsed
 * category's switch; nothing before any disclosure is stored. */
export function DisclosureCategoriesCard({
  categories: { categories, olderRules },
  parsing,
}: {
  categories: DisclosureCategories
  parsing: ReadonlyArray<Parsing>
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
          {Effect.runSync(share(uncategorized, total))} uncategorized
        </span>
      }
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-8 text-[13px] leading-6">
        {categories.map(({ category, disclosures }) => (
          <li
            key={category}
            className="flex items-baseline gap-3 border-b border-border"
          >
            <span className="min-w-0 grow truncate">
              {Effect.runSync(nameOf(category))}
            </span>
            <span className="font-data tabular-nums">
              {Effect.runSync(plain(disclosures))}
            </span>
            <span className="font-data text-secondary-text w-14 text-right tabular-nums">
              {Effect.runSync(share(disclosures, total))}
            </span>
          </li>
        ))}
      </ul>
      <section
        aria-labelledby="disclosure-parsing"
        className="flex flex-col gap-1 text-[13px] leading-6"
      >
        <h3 id="disclosure-parsing" className="font-medium">
          Parsing
        </h3>
        <p className="text-secondary-text leading-5 text-pretty">
          Off, a category's parse run doesn't start and what it read stays; on
          again, its next runs read what waits.
        </p>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-8">
          {parsing.map((each) => (
            <ParsingSwitch key={each.category} {...each} />
          ))}
        </ul>
      </section>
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
