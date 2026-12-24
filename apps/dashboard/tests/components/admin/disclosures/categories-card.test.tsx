import { expect, test } from "vitest"

import { DisclosureCategoriesCard } from "@/components/admin/disclosures/categories-card"
import type { DisclosureCategories } from "@/server/disclosures/disclosure-index"

import { renderAt } from "../../../support/render-at.tsx"

const html = (categories: DisclosureCategories, parsing = true) =>
  renderAt("/", () => (
    <DisclosureCategoriesCard
      categories={categories}
      parsing={[{ category: "register-report", parsing }]}
    />
  ))

const text = async (categories: DisclosureCategories) =>
  (await html(categories)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

test("names each category with its count and share, and the Uncategorized share", async () => {
  const shown = await text({
    categories: [
      { category: "fund-report", disclosures: 45_220 },
      { category: "register-report", disclosures: 35_418 },
      { category: "uncategorized", disclosures: 2_429 },
      { category: "ownership-change", disclosures: 10_412 },
    ],
    olderRules: 0,
  })

  expect(shown).toContain("Categories")
  expect(shown).toContain("2.6% uncategorized")
  expect(shown).toContain("Fund report 45,220 48.4%")
  expect(shown).toContain("Register report 35,418 37.9%")
  expect(shown).toContain("Ownership change 10,412 11.1%")
  expect(shown).toContain("Uncategorized 2,429 2.6%")
})

test("shows Not categorized yet apart, its count with no share, each share of the decided disclosures alone", async () => {
  const shown = await text({
    categories: [
      { category: "not-categorized-yet", disclosures: 6 },
      { category: "register-report", disclosures: 3 },
      { category: "uncategorized", disclosures: 1 },
    ],
    olderRules: 0,
  })

  expect(shown).toMatch(/Not categorized yet 6 (?!\d)/)
  expect(shown).toContain("Register report 3 75.0%")
  expect(shown).toContain("Uncategorized 1 25.0%")
  expect(shown).toContain("25.0% uncategorized")
})

test("shows no share while no disclosure is decided", async () => {
  const shown = await text({
    categories: [{ category: "not-categorized-yet", disclosures: 4 }],
    olderRules: 0,
  })

  expect(shown).toMatch(/Not categorized yet 4 (?!\d)/)
  expect(shown).not.toContain("%")
})

test("says how many are still to be categorized again", async () => {
  const shown = await text({
    categories: [{ category: "uncategorized", disclosures: 3 }],
    olderRules: 2,
  })

  expect(shown).toContain("100.0% uncategorized")
  expect(shown).toContain("2 disclosures are to be categorized again")
})

test("shows nothing before any disclosure is stored", async () => {
  expect(await text({ categories: [], olderRules: 0 })).not.toContain(
    "Categories"
  )
})

test("switches parsing per parsed category, on or off as it stands", async () => {
  const categories: DisclosureCategories = {
    categories: [{ category: "register-report", disclosures: 3 }],
    olderRules: 0,
  }
  for (const parsing of [true, false]) {
    const shown = await html(categories, parsing)
    expect(shown).toMatch(/<h3[^>]*>Parsing<\/h3>/)
    expect(shown).toMatch(
      new RegExp(
        `<label[^>]*><span>Register report</span><[^>]*role="switch"[^>]*aria-checked="${parsing}"`
      )
    )
  }
})
